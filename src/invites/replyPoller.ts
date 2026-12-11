import { ImapFlow } from 'imapflow';
import { ERROR } from '@feathersjs/knex';
import ical from 'node-ical';
import { createHash } from 'crypto';
import type { Application } from '../declarations';
import type { TenantInviteConfig } from '../services/tenantInviteConfigs/tenantInviteConfigs.schema';
import type { MeetingAttendee } from '../services/meetingAttendees/meetingAttendees.schema';
import type { MeetingOccurrenceRsvp } from '../services/meetingOccurrenceRsvps/meetingOccurrenceRsvps.schema';
import { decrypt } from './crypto';
import { imapConnection } from './mailEgress';
import { logger } from '../logger';

const DEFAULT_POLL_MS = 60000;
// How long a REPLY that no meeting here owns is left unread before we consume it anyway.
// Independent deployments can share one invite mailbox, so an unrecognised reply usually
// belongs to a sibling that has not polled yet; a week is long enough to cover one being
// down, after which nobody is coming for it and retention should be allowed to purge it.
const UNCLAIMED_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Small settle before the first cycle so boot is not competing with migrations.

export const POLLER_BOOT_DELAY_MS = 5000;
// Read newest first, so a backlog of old mail does not hold back a reply that just arrived.
const MAX_MESSAGES_PER_CYCLE = 100;

// The unseen messages a poller has read and left unread are not read again while they stay
// unseen; an unclaimed reply keeps its arrival time for the unclaimed window. Kept here, not as
// a flag on the message: \Seen would let retention delete mail that is not ours, and not every
// server keeps custom keywords.
export interface PollState {
	uidValidity?: bigint;
	leftUnread: Map<number, number | null>;
}

export const createPollState = (): PollState => ({ leftUnread: new Map() });

// Data a validator refuses (400) is refused again on every cycle. A database error is not, also
// one the database adapter reports as a 400 (a MySQL deadlock, a row deleted meanwhile).
const refusedByValidator = (err: unknown): boolean =>
	typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 400 && !(ERROR in err);

// Pollers are keyed by MAILBOX identity (host, port, TLS mode, user and password), NOT by
// tenant. Multiple tenants commonly share one invite mailbox (e.g. invitation@edumeet.eu);
// running one poller per tenant means N pollers race on the same inbox — whichever fetches
// first marks a reply \Seen, so the others never see it and replies for some tenants get
// silently consumed.
// One poller per unique mailbox fixes that; reply→meeting resolution is global-by-uid, so a
// single poller correctly updates partstat for every tenant sharing the mailbox.
//
// Separate DEPLOYMENTS (e.g. prod and dev) may also share one mailbox. They have separate
// databases, so a reply belongs to whichever one holds that meeting uid. See the mark-seen
// decision in pollOnce: a deployment consumes only the replies it recognises.
const pollers = new Map<string, { timer: NodeJS.Timeout, stopped: boolean }>();

// The password is part of the key: a config that names another tenant's mailbox without its
// password polls on its own and fails alone, instead of logging in for the others or counting
// as one of the mailbox's tenants.
const mailboxKey = (cfg: TenantInviteConfig, encryptionKey: string | undefined): string => {
	let passHash: string;

	try {
		if (!encryptionKey || !cfg.imapPass) throw new Error('no password');
		passHash = createHash('sha256').update(decrypt(cfg.imapPass, encryptionKey))
			.digest('hex');
	} catch {
		return `unreadable:${cfg.tenantId}`;
	}

	return [
		cfg.imapHost,
		cfg.imapPort ?? 993,
		(cfg.imapSecure ?? true) ? 'tls' : 'plain',
		cfg.imapUser,
		passHash
	].join(':');
};

const mailboxLabel = (cfg: TenantInviteConfig): string =>
	`${cfg.imapUser}@${cfg.imapHost}`;

type IcsPartstat = 'ACCEPTED' | 'DECLINED' | 'TENTATIVE' | 'NEEDS-ACTION';

const normalizePartstat = (raw: string | undefined): IcsPartstat => {
	if (!raw) return 'NEEDS-ACTION';
	const upper = raw.toUpperCase();

	if (upper === 'ACCEPTED' || upper === 'DECLINED' || upper === 'TENTATIVE') return upper;

	return 'NEEDS-ACTION';
};

// Calendar parts arrive encoded. base64 is obvious, but quoted-printable is the trap: the
// raw source still contains a readable-looking BEGIN:VCALENDAR, so matching it directly
// yields an ICS where every "=" is "=3D" and long lines carry soft breaks. PARTSTAT=3DACCEPTED
// then normalizes to NEEDS-ACTION, silently losing the RSVP. Clients reach for
// quoted-printable whenever the ICS is not 7-bit clean, which a non-ASCII CN is enough to
// cause, so decoded candidates are tried before the raw source.
const decodeQuotedPrintable = (input: string): string => {
	const unfolded = input.replace(/[=]\r?\n/g, '');
	const bytes: number[] = [];

	for (let i = 0; i < unfolded.length; i++) {
		const hex = unfolded.substr(i + 1, 2);

		if (unfolded[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(hex)) {
			bytes.push(parseInt(hex, 16));
			i += 2;
		} else {
			for (const b of Buffer.from(unfolded[i], 'utf8')) bytes.push(b);
		}
	}

	return Buffer.from(bytes).toString('utf8');
};

// Parsed by hand, with indexOf only: the regular expressions this replaces backtracked
// quadratically, so one crafted e-mail of a megabyte blocked the event loop for half an hour.
// The number of encoded parts looked at is capped, so the scans stay linear in the message.
const MAX_ENCODED_PARTS = 20;
const MAX_REPLY_BYTES = 1024 * 1024;
const MAX_REPLY_EVENTS = 10;
const ENCODING_HEADER = /Content-Transfer-Encoding:\s*(base64|quoted-printable)/gi;

// The end of the next blank line (a header block's end) from `from`, or -1.
const afterBlankLine = (source: string, from: number): number => {
	const lf = source.indexOf('\n\n', from);
	const crlf = source.indexOf('\n\r\n', from);

	if (lf === -1 && crlf === -1) return -1;
	if (crlf === -1 || (lf !== -1 && lf < crlf)) return lf + 2;

	return crlf + 3;
};

const endOfPart = (source: string, from: number, stopAtBlankLine: boolean): number => {
	let end = source.indexOf('\n--', from);

	if (end === -1) end = source.length;
	if (stopAtBlankLine) {
		const blank = source.indexOf('\n\n', from);
		const blankCrlf = source.indexOf('\n\r\n', from);

		for (const pos of [ blank, blankCrlf ]) if (pos !== -1 && pos < end) end = pos;
	}

	return end;
};

const vcalendarBlocks = (text: string): string[] => {
	const blocks: string[] = [];
	let from = 0;

	for (;;) {
		const begin = text.indexOf('BEGIN:VCALENDAR', from);

		if (begin === -1) break;

		const end = text.indexOf('END:VCALENDAR', begin + 'BEGIN:VCALENDAR'.length + 1);

		if (end === -1) break;

		blocks.push(text.slice(begin, end + 'END:VCALENDAR'.length));
		from = end + 'END:VCALENDAR'.length;
	}

	return blocks;
};

export const extractIcs = (source: string): string | null => {
	const candidates: string[] = [];
	let parts = 0;

	let decodedBytes = 0;

	for (const header of source.matchAll(ENCODING_HEADER)) {
		if (++parts > MAX_ENCODED_PARTS) break;

		const bodyStart = afterBlankLine(source, (header.index ?? 0) + header[0].length);

		if (bodyStart === -1) break;

		const base64 = header[1].toLowerCase() === 'base64';
		const body = source.slice(bodyStart, endOfPart(source, bodyStart, base64)).replace(/\r$/, '');

		// Parts can overlap up to the end of the message; decode at most a message's worth.
		decodedBytes += body.length;
		if (decodedBytes > MAX_REPLY_BYTES) break;

		try {
			candidates.push(base64 ? Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8') : decodeQuotedPrintable(body));
		} catch { /* noop */ }
	}

	candidates.push(source);

	// A reply can carry more than one calendar: its REPLY part plus, in some clients, the
	// original REQUEST attached as invite.ics. Decoded attachments are tried first, so the
	// first hit is not necessarily the REPLY. Prefer a block that is one; otherwise fall back
	// to the first, which processReplyIcs will then correctly refuse as not a reply.
	const blocks = candidates.flatMap(vcalendarBlocks);

	return blocks.find((b) => /^METHOD:REPLY\s*$/mi.test(b)) ?? blocks[0] ?? null;
};

// node-ical yields an attendee as a plain value or as { val, params }.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const attendeeEmail = (att: any): string => String(typeof att === 'string' ? att : (att?.val ?? ''))
	.replace(/^MAILTO:/i, '')
	.trim()
	.toLowerCase();

export interface ReplyOutcome {
	isReply: boolean;
	// attendee rows this deployment recognised, whether or not anything was written. A
	// duplicate reply updates nothing but is still ours, and must be consumed or it is
	// reprocessed every cycle forever.
	claimed: number;
	updated: number;
}

// tenantIds: the tenants the mailbox the reply was read from belongs to. A reply answers
// only for their meetings: what a mailbox holds is vouched for by its own tenants alone.
export const processReplyIcs = async (app: Application, icsSource: string, sender: string | undefined, tenantIds: number[]): Promise<ReplyOutcome> => {
	if (!/^METHOD:REPLY\s*$/mi.test(icsSource)) {
		logger.debug('[invites/replyPoller] ICS is not a REPLY, not parsed');

		return { isReply: false, claimed: 0, updated: 0 };
	}

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	let parsed: any;

	try {
		// A reply needs no recurrence rule; dropping RRULE lines keeps the parser from building one.
		parsed = ical.sync.parseICS(icsSource.replace(/^RRULE[:;].*$/gim, ''));
	} catch (err) {
		logger.warn('[invites/replyPoller] failed to parse ICS body:', err);

		return { isReply: false, claimed: 0, updated: 0 };
	}

	// node-ical stores calendar-level properties (PRODID, VERSION, METHOD) under
	// `parsed.vcalendar`, not at the top level. Fall back to raw-source regex too,
	// because different node-ical versions vary.
	const vcalMethod = parsed?.vcalendar?.method || parsed?.vcalendar?.METHOD;
	const topMethod = parsed?.method || parsed?.METHOD;
	const rawMatch = icsSource.match(/^METHOD:([A-Z-]+)/mi);
	const method = String(vcalMethod || topMethod || rawMatch?.[1] || '').toUpperCase();

	logger.debug(`[invites/replyPoller] parsed ICS, METHOD=${method}`);
	if (method !== 'REPLY') {
		logger.debug(`[invites/replyPoller] ICS preview: ${icsSource.substring(0, 400).replace(/\r?\n/g, ' | ')}`);
		logger.debug(`[invites/replyPoller] parsed top-level keys: ${Object.keys(parsed).join(', ')}`);

		return { isReply: false, claimed: 0, updated: 0 };
	}

	let claimed = 0;
	let updated = 0;

	let events = 0;

	for (const key of Object.keys(parsed)) {
		const ev = parsed[key];

		if (!ev || ev.type !== 'VEVENT' || !ev.uid) continue;
		// A reply answers one meeting, maybe one occurrence of it: a few VEVENTs at most.
		if (++events > MAX_REPLY_EVENTS) break;
		const uid = String(ev.uid);
		const attendeeEntry = ev.attendee;
		// node-ical yields attendee as object or array
		const attendees = Array.isArray(attendeeEntry) ? attendeeEntry : attendeeEntry ? [ attendeeEntry ] : [];

		// RFC 5546 §2.1.5: higher SEQUENCE wins; DTSTAMP is the tiebreaker for equal SEQUENCE.
		// This guards against out-of-order delivery (MTA queuing, retries) where e.g. an
		// ACCEPT email arrives after the user's corrective DECLINE sent 10s later.
		// NaN from an unparseable date would pass the != null checks below and reach the DB,
		// where the insert throws and, before per-message isolation, stalled the whole mailbox.
		const asEpoch = (value: unknown): number | null => {
			if (!value) return null;
			const ms = new Date(value as string).getTime();

			return Number.isFinite(ms) ? ms : null;
		};
		const evDtstampMs = asEpoch(ev.dtstamp) ?? 0;
		const evSequence = Number(ev.sequence ?? 0) || 0;
		// RECURRENCE-ID (epoch ms) = per-occurrence exception to a recurring series.
		// Absent, or unparseable, = series-level response.
		const recurrenceId = asEpoch(ev.recurrenceid);

		logger.debug(`[invites/replyPoller] VEVENT uid=${uid} attendees=${attendees.length} seq=${evSequence} dtstamp=${evDtstampMs} recurrenceId=${recurrenceId ?? 'none'}`);

		// RFC 5546: a REPLY carries the one attendee who answers, but some clients list more.
		// Each would cost database lookups, so only one is read: the one that sent the message,
		// otherwise the first, which the sender check below then refuses.
		const sending = sender?.trim().toLowerCase();
		const answering = attendees.find((att) => attendeeEmail(att) === sending) ?? attendees[0];

		for (const att of answering === undefined ? [] : [ answering ]) {
			const email = attendeeEmail(att);

			if (!email) {
				logger.warn('[invites/replyPoller] attendee has empty email, skipping:', att);
				continue;
			}
			const params = typeof att === 'string' ? {} : (att?.params ?? {});
			const partstat = normalizePartstat(params.PARTSTAT);

			logger.debug(`[invites/replyPoller] attendee email=${email} partstat=${partstat}`);

			// find meeting by uid, then attendee by email
			const meetingsRes = await app.service('meetings').find({
				paginate: false,
				query: { uid, tenantId: { $in: tenantIds } }
			});
			const list = Array.isArray(meetingsRes) ? meetingsRes : (meetingsRes as { data: unknown[] }).data;
			const meeting = (list as Array<{ id: number, sequence?: number | string }>)[0];

			if (!meeting) {
				// Debug, not warn: with deployments sharing a mailbox this is the normal outcome on
				// the non-owner for every single reply. pollOnce reports it at info, and warns
				// only when an unclaimed reply is finally given up on.
				logger.debug(`[invites/replyPoller] no meeting found for uid=${uid}`);
				continue;
			}

			const attsRes = await app.service('meetingAttendees').find({
				paginate: false,
				query: { meetingId: meeting.id, email }
			});
			const aList = Array.isArray(attsRes) ? attsRes : (attsRes as { data: unknown[] }).data;
			const attendeeRow = (aList as MeetingAttendee[])[0];

			if (!attendeeRow?.id) {
				logger.warn(`[invites/replyPoller] no attendee row for meetingId=${meeting.id} email=${email}`);
				continue;
			}

			claimed++;

			// Anyone holding the invitation can name any attendee in the ICS. Only the attendee's
			// own address answers for them; the receiving mail server checks that address for
			// domains that enforce DMARC.
			if (email !== sender?.trim().toLowerCase()) {
				logger.warn(`[invites/replyPoller] REPLY for attendee id=${attendeeRow.id} was not sent from the attendee's address, ignored`);
				continue;
			}

			// A reply cannot be newer than the invitation it answers, nor than now. Otherwise one
			// reply with a huge SEQUENCE or a future DTSTAMP makes every later reply look stale.
			// A whole number from 0: the column refuses anything else, and the poller retries what fails.
			const sequence = Math.max(0, Math.min(Math.floor(evSequence), Number(meeting.sequence) || 0));
			const dtstamp = Math.min(evDtstampMs, Date.now());

			// Per-occurrence exception: write to meetingOccurrenceRsvps; leave series partstat alone.
			if (recurrenceId != null) {
				// Coerce — Postgres bigint columns deserialize as strings and the schema validator rejects non-numbers.
				const attendeeIdNum = Number(attendeeRow.id);
				const rsvpRes = await app.service('meetingOccurrenceRsvps').find({
					paginate: false,
					query: { meetingAttendeeId: attendeeIdNum, recurrenceId }
				});
				const rList = Array.isArray(rsvpRes) ? rsvpRes : (rsvpRes as { data: unknown[] }).data;
				const rsvpRow = (rList as MeetingOccurrenceRsvp[])[0];

				if (rsvpRow?.id) {
					const rSeq = rsvpRow.replySequence != null ? Number(rsvpRow.replySequence) : null;
					const rStamp = rsvpRow.replyDtstamp != null ? Number(rsvpRow.replyDtstamp) : null;

					if (rSeq != null && rStamp != null &&
						(sequence < rSeq || (sequence === rSeq && dtstamp <= rStamp))) {
						logger.info(`[invites/replyPoller] stale occurrence REPLY for attendee id=${attendeeIdNum} recurrenceId=${recurrenceId}, skipping`);
						continue;
					}

					await app.service('meetingOccurrenceRsvps').patch(
						Number(rsvpRow.id),
						{ partstat, replyDtstamp: dtstamp, replySequence: sequence },
						{ provider: undefined }
					);
				} else {
					await app.service('meetingOccurrenceRsvps').create(
						{
							meetingAttendeeId: attendeeIdNum,
							recurrenceId,
							partstat,
							replyDtstamp: dtstamp,
							replySequence: sequence
						},
						{ provider: undefined }
					);
				}
				updated++;
				logger.info(`[invites/replyPoller] occurrence RSVP attendee id=${attendeeIdNum} recurrenceId=${recurrenceId} -> ${partstat} (seq=${sequence})`);
				continue;
			}

			// Series-level: skip if the stored reply is newer per (SEQUENCE, DTSTAMP) — prevents an
			// out-of-order ACCEPT from overwriting a later DECLINE the user sent seconds later.
			// Coerce because bigint columns deserialize as strings in node-postgres.
			const storedSeq = attendeeRow.replySequence != null ? Number(attendeeRow.replySequence) : null;
			const storedDtstamp = attendeeRow.replyDtstamp != null ? Number(attendeeRow.replyDtstamp) : null;

			if (storedSeq != null && storedDtstamp != null) {
				if (sequence < storedSeq || (sequence === storedSeq && dtstamp <= storedDtstamp)) {
					logger.info(`[invites/replyPoller] stale REPLY for attendee id=${attendeeRow.id} (incoming seq=${sequence} dtstamp=${dtstamp} <= stored seq=${storedSeq} dtstamp=${storedDtstamp}), skipping`);
					continue;
				}
			}

			await app.service('meetingAttendees').patch(
				attendeeRow.id,
				{ partstat, replyDtstamp: dtstamp, replySequence: sequence },
				{ provider: undefined }
			);
			updated++;
			logger.info(`[invites/replyPoller] updated partstat for attendee id=${attendeeRow.id} to ${partstat} (seq=${sequence})`);
		}
	}

	logger.info(`[invites/replyPoller] processed REPLY, ${claimed} attendee(s) recognised, ${updated} updated`);

	return { isReply: true, claimed, updated };
};

export const pollOnce = async (
	app: Application,
	tenantConfig: TenantInviteConfig,
	tenantIds: number[] = [ Number(tenantConfig.tenantId) ],
	state: PollState = createPollState()
): Promise<void> => {
	if (!tenantConfig.imapHost) return;
	const invites = app.get('invites');

	if (!invites?.encryptionKey) return;
	const mb = mailboxLabel(tenantConfig);

	// Guard against misconfigured IMAP: empty user or password would always fail auth.
	// Log a clear message once per cycle instead of spamming imap errors.
	if (!tenantConfig.imapUser || !tenantConfig.imapPass) {
		logger.warn(`[invites/replyPoller] mailbox ${mb} IMAP credentials incomplete (user or password empty) — poll skipped`);

		return;
	}

	logger.info(`[invites/replyPoller] mailbox ${mb} polling ${tenantConfig.imapHost}:${tenantConfig.imapPort ?? 993}`);

	let client: ImapFlow | undefined;

	try {
		client = new ImapFlow({
			host: tenantConfig.imapHost,
			port: tenantConfig.imapPort ?? 993,
			secure: tenantConfig.imapSecure ?? true,
			// The address connected to is checked, and the password is sent only over TLS.
			...imapConnection(app, tenantConfig.imapHost, Boolean(tenantConfig.imapSecure ?? true)),
			auth: {
				user: tenantConfig.imapUser,
				pass: decrypt(tenantConfig.imapPass, invites.encryptionKey)
			},
			logger: false,
			// Bound every phase so a hung TCP / firewall blackhole can't freeze the poller.
			// 30s is well under the 60s default poll interval — if a cycle exceeds it, the
			// socket raises and the outer try/catch recovers for the next cycle.
			socketTimeout: 30000
		});

		// ImapFlow emits 'error' asynchronously for socket issues (e.g. ETIMEOUT)
		// that can arrive AFTER our try/catch completes. Without a listener,
		// Node treats it as unhandled and crashes the whole process.
		client.on('error', (err) => {
			logger.warn(`[invites/replyPoller] mailbox ${mb} IMAP async error (ignored): ${(err as Error)?.message ?? err}`);
		});

		await client.connect();
		logger.info(`[invites/replyPoller] mailbox ${mb} connected to IMAP`);
		const lock = await client.getMailboxLock('INBOX');

		try {
			let readCount = 0;
			let icsFoundCount = 0;
			let unclaimedCount = 0;
			const uidsToMarkSeen: number[] = [];
			const uidValidity = client.mailbox ? client.mailbox.uidValidity : undefined;

			if (state.uidValidity !== uidValidity) {
				state.leftUnread.clear();
				state.uidValidity = uidValidity;
			}

			const unseen = await client.search({ seen: false }, { uid: true }) || [];
			const stillUnseen = new Set(unseen);
			const due = new Set<number>();

			for (const [ uid, arrivedMs ] of state.leftUnread) {
				if (!stillUnseen.has(uid)) {
					state.leftUnread.delete(uid);
				} else if (arrivedMs !== null && Date.now() - arrivedMs > UNCLAIMED_TTL_MS) {
					logger.warn(`[invites/replyPoller] msg uid=${uid} is a REPLY no meeting here owns and is older than the unclaimed window; marking seen`);
					state.leftUnread.delete(uid);
					due.add(uid);
					uidsToMarkSeen.push(uid);
				}
			}

			const toRead = unseen.filter((uid) => !state.leftUnread.has(uid) && !due.has(uid)).slice(-MAX_MESSAGES_PER_CYCLE);

			// A reply is a few kilobytes; only the start of a larger message is fetched and parsed.
			const messages = toRead.length > 0
				? client.fetch(toRead, { source: { maxLength: MAX_REPLY_BYTES }, envelope: true, internalDate: true, uid: true }, { uid: true })
				: [];

			for await (const msg of messages) {
				readCount++;
				if (!msg.source) continue;

				const ics = extractIcs(msg.source.toString('utf8'));

				if (!ics) {
					logger.debug(`[invites/replyPoller] msg uid=${msg.uid} has no VCALENDAR block`);
					state.leftUnread.set(msg.uid, null);
					continue;
				}

				icsFoundCount++;

				// One bad message must not take the batch down with it. Before this, a throw here
				// escaped the fetch loop and uidsToMarkSeen was discarded, so every message in the
				// batch was re-fetched next cycle and a permanently unprocessable one stalled the
				// mailbox for good. Unmarked on failure, so a transient error still retries.
				try {
					const from = msg.envelope?.from ?? [];
					const outcome = await processReplyIcs(app, ics, from.length === 1 ? from[0].address : undefined, tenantIds);

					if (!outcome.isReply) {
						state.leftUnread.set(msg.uid, null);
						continue;
					}

					// Marking a message \Seen hides it from every other client of this mailbox, so
					// only consume replies this deployment actually recognised. An unrecognised one
					// most likely belongs to a sibling deployment sharing the mailbox that has not
					// polled yet; consuming it would silently lose that RSVP for good.
					if (outcome.claimed > 0) {
						uidsToMarkSeen.push(msg.uid);
						continue;
					}

					// The time the mail server received it: the sender writes the Date header.
					const arrivedMs = msg.internalDate ? new Date(msg.internalDate).getTime() : NaN;

					if (Number.isFinite(arrivedMs) && Date.now() - arrivedMs > UNCLAIMED_TTL_MS) {
						logger.warn(`[invites/replyPoller] msg uid=${msg.uid} is a REPLY no meeting here owns and is older than the unclaimed window; marking seen`);
						uidsToMarkSeen.push(msg.uid);
					} else {
						state.leftUnread.set(msg.uid, Number.isFinite(arrivedMs) ? arrivedMs : null);
						unclaimedCount++;
					}
				} catch (err) {
					// Any other error, the database being down for one, is retried.
					if (refusedByValidator(err)) {
						logger.warn(`[invites/replyPoller] msg uid=${msg.uid} was refused, not read again: ${(err as Error).message}`);
						state.leftUnread.set(msg.uid, null);
					} else {
						logger.error(`[invites/replyPoller] msg uid=${msg.uid} failed to process, left unread:`, err);
					}
				}
			}

			// Mark all successfully processed messages as Seen in one STORE command AFTER
			// the FETCH iterator is fully drained. Running STORE inside the FETCH loop
			// causes some IMAP servers to stop responding until the socket times out.
			if (uidsToMarkSeen.length > 0) {
				try {
					await client.messageFlagsAdd(uidsToMarkSeen, [ '\\Seen' ], { uid: true });
				} catch (err) {
					logger.warn('[invites/replyPoller] batch flag update failed (messages will reprocess next cycle):', err);
				}
			}

			if (readCount > 0) {
				logger.info(`[invites/replyPoller] mailbox ${mb} read ${readCount} of ${unseen.length} unseen message(s), ${icsFoundCount} had ICS`);
			}

			if (unclaimedCount > 0) {
				logger.info(`[invites/replyPoller] mailbox ${mb} left ${unclaimedCount} reply(ies) unread for another deployment sharing this mailbox`);
			}

			// Retention cleanup: purge SEEN messages older than the retention window so the
			// dedicated invite mailbox doesn't grow unbounded. Only touches messages we've
			// already flagged as processed — unprocessed mail (welcome emails, junk) is left alone.
			//   retentionDays === 0 → delete on the next cycle of the following day (IMAP
			//                            SEARCH BEFORE compares dates, not instants)
			//   retentionDays > 0   → delete messages older than N days
			//   retentionDays < 0   → cleanup fully disabled (e.g. -1)
			//   omitted / non-numeric → default 30
			const retentionRaw = invites?.imapRetentionDays;
			const retentionDays = typeof retentionRaw === 'number' ? retentionRaw : 30;

			if (retentionDays >= 0) {
				try {
					const cutoff = new Date(Date.now() - (retentionDays * 24 * 60 * 60 * 1000));
					const oldUids = await client.search({ before: cutoff, seen: true }, { uid: true });

					if (oldUids && oldUids.length > 0) {
						await client.messageDelete(oldUids, { uid: true });
						logger.info(`[invites/replyPoller] mailbox ${mb} purged ${oldUids.length} message(s) (retention=${retentionDays}d)`);
					}
				} catch (err) {
					logger.warn('[invites/replyPoller] retention cleanup failed (non-fatal):', err);
				}
			}
		} finally {
			lock.release();
		}
	} catch (err) {
		logger.warn(`[invites/replyPoller] mailbox ${mb} poll failed:`, err);
	} finally {
		if (client) {
			try { await client.logout(); } catch { /* noop */ }
			logger.info(`[invites/replyPoller] mailbox ${mb} poll cycle complete`);
		}
	}
};

const startPoller = (app: Application, key: string, cfg: TenantInviteConfig, tenantIds: number[]): void => {
	const invites = app.get('invites');
	const intervalMs = invites?.imapPollIntervalMs ?? DEFAULT_POLL_MS;
	const bootDelayMs = invites?.imapPollBootDelayMs ?? POLLER_BOOT_DELAY_MS;
	const state = { timer: undefined as unknown as NodeJS.Timeout, stopped: false };
	const pollState = createPollState();

	// Rescheduling lives in the finally: a rejection escaping here would otherwise both
	// surface as an unhandled rejection and end the poller for good, so RSVP processing would
	// stop until the next restart with nothing but a missing log line to show for it.
	const tick = async () => {
		if (state.stopped) return;
		try {
			await pollOnce(app, cfg, tenantIds, pollState);
		} catch (err) {
			logger.error(`[invites/replyPoller] mailbox ${mailboxLabel(cfg)} poll cycle threw:`, err);
		} finally {
			if (!state.stopped) state.timer = setTimeout(tick, intervalMs);
		}
	};

	state.timer = setTimeout(tick, bootDelayMs);
	pollers.set(key, state);
};

const stopPoller = (key: string): void => {
	const existing = pollers.get(key);

	if (existing) {
		existing.stopped = true;
		if (existing.timer) clearTimeout(existing.timer);
		pollers.delete(key);
	}
};

// Reconcile running pollers against the full set of tenant invite configs. Collapses
// tenants that share a mailbox (see mailboxKey) into a single poller. Call this on boot
// and on every tenantInviteConfig create/patch/remove. Simple + correct: tear everything
// down and rebuild for the desired mailbox set — config changes are infrequent (admin
// action), so the brief reconnect is irrelevant, and a full rebuild guarantees current
// credentials (we can't reliably diff AES-GCM-encrypted passwords, which re-encrypt each save).
// One representative config per unique mailbox: first enabled config with full IMAP creds
// wins. Reading one shared mailbox needs one credential, unlike sending, where each tenant
// must authenticate as itself.
export const desiredMailboxes = (configs: TenantInviteConfig[], encryptionKey: string | undefined): Map<string, TenantInviteConfig> => {
	const desired = new Map<string, TenantInviteConfig>();

	for (const cfg of configs) {
		if (!cfg.enabled || !cfg.imapHost || !cfg.imapUser || !cfg.imapPass) continue;
		const key = mailboxKey(cfg, encryptionKey);

		if (!desired.has(key)) desired.set(key, cfg);
	}

	return desired;
};

// The tenants that have a mailbox configured and enabled, by mailbox. Replies read from a
// mailbox are applied to the meetings of these tenants only.
export const mailboxTenants = (configs: TenantInviteConfig[], encryptionKey: string | undefined): Map<string, number[]> => {
	const tenants = new Map<string, number[]>();

	for (const cfg of configs) {
		if (!cfg.enabled || !cfg.imapHost || !cfg.imapUser || !cfg.imapPass) continue;
		const key = mailboxKey(cfg, encryptionKey);

		tenants.set(key, [ ...(tenants.get(key) ?? []), Number(cfg.tenantId) ]);
	}

	return tenants;
};

export const reconcilePollers = (app: Application, configs: TenantInviteConfig[]): void => {
	stopAllPollers();

	const encryptionKey = app.get('invites')?.encryptionKey;
	const tenants = mailboxTenants(configs, encryptionKey);

	for (const [ key, cfg ] of desiredMailboxes(configs, encryptionKey)) {
		startPoller(app, key, cfg, tenants.get(key) ?? []);
	}
};

export const stopAllPollers = (): void => {
	for (const key of Array.from(pollers.keys())) {
		stopPoller(key);
	}
};
