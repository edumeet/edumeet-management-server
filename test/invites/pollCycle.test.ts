import assert from 'assert';
import { BadRequest } from '@feathersjs/errors';
import { ERROR } from '@feathersjs/knex';

import { encrypt } from '../../src/invites/crypto';
import { pollOnce, desiredMailboxes, mailboxTenants, createPollState } from '../../src/invites/replyPoller';
import type { Application } from '../../src/declarations';
import type { TenantInviteConfig } from '../../src/services/tenantInviteConfigs/tenantInviteConfigs.schema';
import { logger } from '../../src/logger';

const KEY = 'a1'.repeat(32);

// eslint-disable-next-line @typescript-eslint/no-require-imports
const imapModule = require('imapflow');
const realImapFlow = imapModule.ImapFlow;

// Silencing the transports (done in before()) still lets logger.warn be called, so the
// level a message is emitted at can be pinned by replacing the method for one test.
const captureWarnings = (): { calls: string[], restore: () => void } => {
	const calls: string[] = [];
	const original = logger.warn;

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(logger as any).warn = (...args: unknown[]) => {
		calls.push(String(args[0]));

		return logger;
	};

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	return { calls, restore: () => { (logger as any).warn = original; } };
};

interface Message { uid: number; source: string | null; internalDate?: Date; envelope?: { date?: Date, from?: Array<{ address?: string }> } }

// records the order of IMAP operations so the test can prove STORE runs after the FETCH
// iterator drains, which is the ordering some servers hang on if violated
interface Trace {
	ops: string[];
	flagged: number[][];
	deleted: number[][];
	searches: Array<Record<string, unknown>>;
	fetchRange: number[] | undefined;
	fetchQuery: Record<string, unknown> | undefined;
	locksReleased: number;
	loggedOut: number;
	constructed: Array<Record<string, unknown>>;
}

const installImap = (messages: Message[], opts: {
	connectError?: Error;
	flagError?: Error;
	searchError?: Error;
	unseenSearchError?: Error;
	oldUids?: number[];
	uidValidity?: bigint;
} = {}): Trace => {
	const trace: Trace = {
		ops: [],
		flagged: [],
		deleted: [],
		searches: [],
		fetchRange: undefined,
		fetchQuery: undefined,
		locksReleased: 0,
		loggedOut: 0,
		constructed: []
	};

	const seen = new Set<number>();

	imapModule.ImapFlow = class {
		mailbox = { uidValidity: opts.uidValidity ?? 1n };
		constructor(options: Record<string, unknown>) { trace.constructed.push(options); }
		on(): void { /* noop */ }
		async connect(): Promise<void> {
			if (opts.connectError) throw opts.connectError;
			trace.ops.push('connect');
		}
		async getMailboxLock(): Promise<{ release: () => void }> {
			trace.ops.push('lock');

			return { release: () => { trace.locksReleased++; trace.ops.push('release'); } };
		}
		fetch(range: number[], query: Record<string, unknown>): AsyncGenerator<Message> {
			trace.fetchRange = range;
			trace.fetchQuery = query;

			return (async function *gen() {
				for (const msg of messages) {
					if (!range.includes(msg.uid)) continue;
					trace.ops.push(`fetch:${msg.uid}`);
					yield msg;
				}
			})();
		}
		async messageFlagsAdd(uids: number[]): Promise<void> {
			if (opts.flagError) throw opts.flagError;
			trace.ops.push('flag');
			trace.flagged.push(uids);
			uids.forEach((uid) => seen.add(uid));
		}
		async search(query: Record<string, unknown>): Promise<number[]> {
			trace.ops.push('search');
			trace.searches.push(query);
			if (query.seen === false) {
				if (opts.unseenSearchError) throw opts.unseenSearchError;

				return messages.map((m) => m.uid).filter((uid) => !seen.has(uid));
			}
			if (opts.searchError) throw opts.searchError;

			return opts.oldUids ?? [];
		}
		async messageDelete(uids: number[]): Promise<void> {
			trace.ops.push('delete');
			trace.deleted.push(uids);
		}
		async logout(): Promise<void> { trace.loggedOut++; trace.ops.push('logout'); }
	};

	return trace;
};

const cfg = (over: Partial<TenantInviteConfig> = {}): TenantInviteConfig => ({
	id: 1,
	tenantId: 1,
	enabled: true,
	organizerAddress: 'invitation@example.com',
	organizerName: 'Invites',
	smtpHost: 'smtp.example.com',
	smtpPort: 465,
	smtpSecure: true,
	smtpUser: 'invitation@example.com',
	smtpPass: encrypt('secret', KEY),
	imapHost: 'imap.example.com',
	imapPort: 993,
	imapSecure: true,
	imapUser: 'invitation@example.com',
	imapPass: encrypt('secret', KEY),
	createdAt: 0,
	updatedAt: 0,
	...over
} as unknown as TenantInviteConfig);

const replyMessage = (uid: number, meetingUid: string, receivedAt = new Date()): Message => ({
	uid,
	internalDate: receivedAt,
	envelope: { date: new Date(), from: [ { address: 'guest@example.org' } ] },
	source: [
		'From: guest@example.org',
		'Content-Type: text/calendar; method=REPLY',
		'Content-Transfer-Encoding: 7bit',
		'',
		'BEGIN:VCALENDAR',
		'VERSION:2.0',
		'METHOD:REPLY',
		'BEGIN:VEVENT',
		`UID:${meetingUid}`,
		'SEQUENCE:1',
		'DTSTAMP:20260910T090000Z',
		'ATTENDEE;PARTSTAT=ACCEPTED:mailto:guest@example.org',
		'END:VEVENT',
		'END:VCALENDAR',
		''
	].join('\r\n')
});

const plainMessage = (uid: number): Message => ({
	uid,
	source: 'From: someone@example.org\r\nSubject: hello\r\n\r\nnot a calendar message\r\n'
});

const requestMessage = (uid: number): Message => ({
	uid,
	envelope: { date: new Date(), from: [ { address: 'someone@example.org' } ] },
	source: [
		'From: someone@example.org',
		'Content-Type: text/calendar; method=REQUEST',
		'',
		'BEGIN:VCALENDAR',
		'METHOD:REQUEST',
		'BEGIN:VEVENT',
		'UID:uid-1@meet.example.edu',
		'END:VEVENT',
		'END:VCALENDAR',
		''
	].join('\r\n')
});

const fetched = (trace: Trace): string[] => trace.ops.filter((op) => op.startsWith('fetch:'));
const retentionSearch = (trace: Trace): Record<string, unknown> | undefined => trace.searches.find((q) => q.seen === true);
const DAY_MS = 24 * 60 * 60 * 1000;

// meetings whose uid is 'boom' make processing throw, standing in for a DB blip
const app = (retentionDays?: number): Application => ({
	get: (k: string) => {
		if (k === 'invites') {
			return retentionDays === undefined
				? { encryptionKey: KEY }
				: { encryptionKey: KEY, imapRetentionDays: retentionDays };
		}

		return undefined;
	},
	service: (name: string) => {
		if (name === 'meetings') {
			return {
				find: async (params: { query: { uid: string } }) => {
					if (params.query.uid === 'boom') throw new Error('database is down');
					if (params.query.uid === 'refused') throw new BadRequest('validation failed');
					if (params.query.uid === 'deadlock') throw Object.assign(new BadRequest('Deadlock found'), { [ERROR]: new Error('ER_LOCK_DEADLOCK') });
					if (params.query.uid === 'not-ours') return [];

					return [ { id: 11, sequence: 1 } ];
				}
			};
		}
		if (name === 'meetingAttendees') {
			return {
				find: async () => [ { id: 22, meetingId: 11, email: 'guest@example.org' } ],
				patch: async () => ({})
			};
		}
		throw new Error(`unexpected service ${name}`);
	}
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any as Application;

describe('poll cycle', () => {
	before(() => logger.transports.forEach((t) => (t.silent = true)));
	after(() => {
		logger.transports.forEach((t) => (t.silent = false));
		imapModule.ImapFlow = realImapFlow;
	});

	it('asks for the unseen messages, then fetches them by uid with source, envelope and arrival time', async () => {
		const trace = installImap([ plainMessage(3), plainMessage(4) ]);

		await pollOnce(app(), cfg());

		assert.deepStrictEqual(trace.searches[0], { seen: false });
		assert.deepStrictEqual(trace.fetchRange, [ 3, 4 ]);
		assert.strictEqual(trace.fetchQuery?.uid, true);
		assert.strictEqual(trace.fetchQuery?.internalDate, true);
		assert.strictEqual(trace.fetchQuery?.envelope, true);
		assert.ok(trace.fetchQuery?.source);
	});

	it('fetches nothing when nothing is unseen', async () => {
		const trace = installImap([]);

		await pollOnce(app(), cfg());

		assert.strictEqual(trace.fetchRange, undefined);
	});

	it('connects with the configured host, port and TLS setting', async () => {
		const trace = installImap([]);

		await pollOnce(app(), cfg({ imapHost: 'mail.example.net', imapPort: 143, imapSecure: false }));

		assert.strictEqual(trace.constructed[0].host, 'mail.example.net');
		assert.strictEqual(trace.constructed[0].port, 143);
		assert.strictEqual(trace.constructed[0].secure, false);
		assert.strictEqual((trace.constructed[0].auth as { pass: string }).pass, 'secret');
	});

	it('defaults the port to 993 and TLS to on', async () => {
		const trace = installImap([]);

		await pollOnce(app(), cfg({ imapPort: undefined, imapSecure: undefined }));

		assert.strictEqual(trace.constructed[0].port, 993);
		assert.strictEqual(trace.constructed[0].secure, true);
	});

	describe('marking processed mail', () => {
		it('flags a processed reply', async () => {
			const trace = installImap([ replyMessage(7, 'uid-1@meet.example.edu') ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [ [ 7 ] ]);
		});

		it('applies a reply only when its From address is the attendee\'s', async () => {
			const patched: unknown[] = [];
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const base = app() as any;
			const recording = {
				...base,
				service: (name: string) => (name === 'meetingAttendees'
					? { ...base.service(name), patch: async (id: unknown) => patched.push(id) }
					: base.service(name))
			} as Application;
			const forged = replyMessage(4, 'uid-1@meet.example.edu');

			forged.envelope = { date: new Date(), from: [ { address: 'other.guest@example.org' } ] };
			const trace = installImap([ forged, replyMessage(5, 'uid-1@meet.example.edu') ]);

			await pollOnce(recording, cfg());

			assert.deepStrictEqual(patched, [ 22 ]);
			assert.deepStrictEqual(trace.flagged, [ [ 4, 5 ] ]);
		});

		it('issues one STORE only after the fetch iterator has drained', async () => {
			const trace = installImap([
				replyMessage(1, 'uid-1@meet.example.edu'),
				replyMessage(2, 'uid-1@meet.example.edu'),
				replyMessage(3, 'uid-1@meet.example.edu')
			]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [ [ 1, 2, 3 ] ], 'one batched STORE, not one per message');

			const lastFetch = trace.ops.lastIndexOf('fetch:3');
			const flag = trace.ops.indexOf('flag');

			assert.ok(flag > lastFetch, `STORE inside FETCH hangs some servers: ${trace.ops.join(',')}`);
		});

		it('leaves a message with no calendar part unread', async () => {
			const trace = installImap([ plainMessage(9) ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [], 'unrelated mail must not be consumed');
		});

		it('leaves a reply for an unknown attendee mailbox alone but still consumes it', async () => {
			const trace = installImap([ replyMessage(5, 'uid-1@meet.example.edu') ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [ [ 5 ] ]);
		});

		it('keeps processing the batch when one message throws, and leaves that one unread', async () => {
			const trace = installImap([
				replyMessage(1, 'uid-1@meet.example.edu'),
				replyMessage(2, 'boom'),
				replyMessage(3, 'uid-1@meet.example.edu')
			]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(
				trace.flagged,
				[ [ 1, 3 ] ],
				'a poison message must not cost the whole batch its progress'
			);
		});

		it('survives a failed STORE without throwing', async () => {
			const trace = installImap([ replyMessage(1, 'uid-1@meet.example.edu') ], { flagError: new Error('NO') });

			await pollOnce(app(), cfg());

			assert.strictEqual(trace.loggedOut, 1);
		});
	});

	// Independent deployments can share one invite mailbox. Each holds only its own meetings,
	// so consuming a reply it does not recognise would silently lose that RSVP for the sibling
	// that does. \Seen is mailbox-wide state, which is why this matters.
	describe('a mailbox shared with another deployment', () => {
		it('leaves a reply for a meeting it does not have unread', async () => {
			const trace = installImap([ replyMessage(1, 'not-ours') ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [], 'consuming it would lose the sibling deployment its RSVP');
		});

		it('does not warn about a reply that simply belongs to the other deployment', async () => {
			// on the non-owner this happens for every reply, so a warn would page for normal traffic
			installImap([ replyMessage(1, 'not-ours') ]);
			const warnings = captureWarnings();

			try {
				await pollOnce(app(), cfg());
			} finally {
				warnings.restore();
			}

			assert.deepStrictEqual(warnings.calls, []);
		});

		it('does warn when it finally gives up on an unclaimed reply', async () => {
			const old = new Date(Date.now() - (8 * DAY_MS));

			installImap([ replyMessage(1, 'not-ours', old) ]);
			const warnings = captureWarnings();

			try {
				await pollOnce(app(), cfg());
			} finally {
				warnings.restore();
			}

			assert.strictEqual(warnings.calls.length, 1);
			assert.match(warnings.calls[0], /older than the unclaimed window/);
		});

		it('consumes only the replies it recognises out of a mixed batch', async () => {
			const trace = installImap([
				replyMessage(1, 'uid-1@meet.example.edu'),
				replyMessage(2, 'not-ours'),
				replyMessage(3, 'uid-1@meet.example.edu')
			]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [ [ 1, 3 ] ]);
		});

		it('gives up on an unclaimed reply once it is older than the window', async () => {
			const old = new Date(Date.now() - (8 * DAY_MS));
			const trace = installImap([ replyMessage(1, 'not-ours', old) ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [ [ 1 ] ], 'nobody is coming for it, so let retention purge it');
		});

		it('keeps waiting while an unclaimed reply is still recent', async () => {
			const recent = new Date(Date.now() - (60 * 60 * 1000));
			const trace = installImap([ replyMessage(1, 'not-ours', recent) ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, []);
		});

		it('judges the age by the time the mail server received it, not the Date header the sender wrote', async () => {
			const backdated = replyMessage(1, 'not-ours');

			backdated.envelope = { date: new Date(Date.now() - (30 * DAY_MS)), from: [ { address: 'guest@example.org' } ] };
			const trace = installImap([ backdated ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [], 'a sender must not be able to have a reply consumed at once');
		});

		it('waits rather than guessing when the message has no usable date', async () => {
			const msg = replyMessage(1, 'not-ours');

			msg.internalDate = undefined;
			const trace = installImap([ msg ]);

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, [], 'never consume what cannot be shown to be abandoned');
		});
	});

	describe('mail left unread', () => {
		it('reads a message it leaves unread only once while it stays unseen', async () => {
			const state = createPollState();
			const messages = [ plainMessage(1), requestMessage(2), replyMessage(3, 'not-ours') ];
			const first = installImap(messages);

			await pollOnce(app(), cfg(), undefined, state);
			assert.deepStrictEqual(fetched(first), [ 'fetch:1', 'fetch:2', 'fetch:3' ]);

			const second = installImap(messages);

			await pollOnce(app(), cfg(), undefined, state);
			assert.strictEqual(second.fetchRange, undefined, `read again: ${fetched(second).join(',')}`);
			assert.deepStrictEqual(second.flagged, []);
		});

		it('reads a new message next to the ones it has already read', async () => {
			const state = createPollState();

			installImap([ plainMessage(1), plainMessage(2) ]);
			await pollOnce(app(), cfg(), undefined, state);

			const trace = installImap([ plainMessage(1), plainMessage(2), replyMessage(3, 'uid-1@meet.example.edu') ]);

			await pollOnce(app(), cfg(), undefined, state);
			assert.deepStrictEqual(trace.fetchRange, [ 3 ]);
			assert.deepStrictEqual(trace.flagged, [ [ 3 ] ]);
		});

		it('reads a message again when processing it failed', async () => {
			const state = createPollState();

			installImap([ replyMessage(1, 'boom') ]);
			await pollOnce(app(), cfg(), undefined, state);

			const trace = installImap([ replyMessage(1, 'boom') ]);

			await pollOnce(app(), cfg(), undefined, state);
			assert.deepStrictEqual(fetched(trace), [ 'fetch:1' ], 'a transient error must still retry');
		});

		it('does not read again a message whose data was refused (400), as it would be on every cycle', async () => {
			const state = createPollState();
			const warnings = captureWarnings();

			try {
				installImap([ replyMessage(1, 'refused') ]);
				await pollOnce(app(), cfg(), undefined, state);
			} finally {
				warnings.restore();
			}

			const trace = installImap([ replyMessage(1, 'refused') ]);

			await pollOnce(app(), cfg(), undefined, state);
			assert.deepStrictEqual(fetched(trace), []);
			assert.deepStrictEqual(trace.flagged, [], 'refused is not consumed: it stays unread for whoever reads the mailbox');
			assert.match(warnings.calls.join('\n'), /was refused, not read again/);
		});

		it('reads again a message whose processing hit a database error reported as a 400', async () => {
			const state = createPollState();

			installImap([ replyMessage(1, 'deadlock') ]);
			await pollOnce(app(), cfg(), undefined, state);

			const trace = installImap([ replyMessage(1, 'deadlock') ]);

			await pollOnce(app(), cfg(), undefined, state);
			assert.deepStrictEqual(fetched(trace), [ 'fetch:1' ], 'a deadlock passes; its RSVP must not be lost');
		});

		it('consumes an unclaimed reply when the window has passed, without reading it again', async () => {
			const state = createPollState();

			state.uidValidity = 1n;
			state.leftUnread.set(1, Date.now() - (8 * DAY_MS));
			state.leftUnread.set(2, Date.now() - DAY_MS);
			const trace = installImap([ replyMessage(1, 'not-ours'), replyMessage(2, 'not-ours') ]);
			const warnings = captureWarnings();

			try {
				await pollOnce(app(), cfg(), undefined, state);
			} finally {
				warnings.restore();
			}

			assert.deepStrictEqual(trace.flagged, [ [ 1 ] ]);
			assert.deepStrictEqual(fetched(trace), []);
			assert.deepStrictEqual([ ...state.leftUnread.keys() ], [ 2 ]);
			assert.strictEqual(warnings.calls.length, 1);
			assert.match(warnings.calls[0], /older than the unclaimed window/);
		});

		it('forgets a message once it is no longer unseen', async () => {
			const state = createPollState();

			state.uidValidity = 1n;
			state.leftUnread.set(1, null);
			state.leftUnread.set(2, null);
			installImap([ plainMessage(2) ]);

			await pollOnce(app(), cfg(), undefined, state);

			assert.deepStrictEqual([ ...state.leftUnread.keys() ], [ 2 ]);
		});

		it('starts over when the mailbox has new uids (UIDVALIDITY)', async () => {
			const state = createPollState();

			state.uidValidity = 1n;
			state.leftUnread.set(1, null);
			const trace = installImap([ plainMessage(1) ], { uidValidity: 2n });

			await pollOnce(app(), cfg(), undefined, state);

			assert.deepStrictEqual(fetched(trace), [ 'fetch:1' ]);
		});

		it('reads at most 100 messages a cycle, the newest first', async () => {
			const state = createPollState();
			const messages = Array.from({ length: 150 }, (_, i) => plainMessage(i + 1));
			const first = installImap(messages);

			await pollOnce(app(), cfg(), undefined, state);
			assert.strictEqual(first.fetchRange?.length, 100);
			assert.strictEqual(first.fetchRange?.[0], 51);
			assert.strictEqual(first.fetchRange?.[99], 150);

			const second = installImap(messages);

			await pollOnce(app(), cfg(), undefined, state);
			assert.deepStrictEqual(second.fetchRange, Array.from({ length: 50 }, (_, i) => i + 1));

			const third = installImap(messages);

			await pollOnce(app(), cfg(), undefined, state);
			assert.strictEqual(third.fetchRange, undefined);
		});
	});

	describe('retention cleanup', () => {
		it('purges seen mail older than the window', async () => {
			const trace = installImap([], { oldUids: [ 4, 5 ] });

			await pollOnce(app(30), cfg());

			assert.deepStrictEqual(trace.deleted, [ [ 4, 5 ] ]);
			assert.ok(retentionSearch(trace), 'only mail we already processed may be purged');
			assert.ok(retentionSearch(trace)?.before instanceof Date);
		});

		it('does not delete when nothing is old enough', async () => {
			const trace = installImap([], { oldUids: [] });

			await pollOnce(app(30), cfg());

			assert.deepStrictEqual(trace.deleted, []);
		});

		it('is disabled by a negative retention', async () => {
			const trace = installImap([], { oldUids: [ 4 ] });

			await pollOnce(app(-1), cfg());

			assert.strictEqual(retentionSearch(trace), undefined, 'a negative retention must not even search');
			assert.deepStrictEqual(trace.deleted, []);
		});

		it('defaults to a 30 day window when unset', async () => {
			const trace = installImap([], { oldUids: [] });

			await pollOnce(app(), cfg());

			const before = retentionSearch(trace)?.before as Date;
			const days = (Date.now() - before.getTime()) / (24 * 60 * 60 * 1000);

			assert.ok(days > 29.9 && days < 30.1, `expected a 30 day cutoff, got ${days}`);
		});

		it('survives a failed purge without throwing', async () => {
			const trace = installImap([], { searchError: new Error('NO') });

			await pollOnce(app(30), cfg());

			assert.strictEqual(trace.loggedOut, 1);
		});
	});

	describe('teardown and guards', () => {
		it('releases the mailbox lock and logs out', async () => {
			const trace = installImap([ replyMessage(1, 'uid-1@meet.example.edu') ]);

			await pollOnce(app(), cfg());

			assert.strictEqual(trace.locksReleased, 1);
			assert.strictEqual(trace.loggedOut, 1);
			assert.ok(trace.ops.indexOf('release') < trace.ops.indexOf('logout'));
		});

		it('releases the lock even when the cycle fails midway', async () => {
			const trace = installImap([], { unseenSearchError: new Error('boom') });

			await pollOnce(app(30), cfg());

			assert.strictEqual(trace.locksReleased, 1);
		});

		it('does not throw when the connection fails', async () => {
			const trace = installImap([], { connectError: new Error('ETIMEDOUT') });

			await pollOnce(app(), cfg());

			assert.deepStrictEqual(trace.flagged, []);
		});

		it('never connects with no imap host', async () => {
			const trace = installImap([]);

			await pollOnce(app(), cfg({ imapHost: undefined }));

			assert.deepStrictEqual(trace.constructed, []);
		});

		it('never connects with incomplete credentials', async () => {
			const noUser = installImap([]);

			await pollOnce(app(), cfg({ imapUser: undefined }));
			assert.deepStrictEqual(noUser.constructed, []);

			const noPass = installImap([]);

			await pollOnce(app(), cfg({ imapPass: undefined }));
			assert.deepStrictEqual(noPass.constructed, []);
		});

		it('never connects without a server encryption key', async () => {
			const trace = installImap([]);
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const keyless = { get: () => undefined, service: () => ({}) } as any as Application;

			await pollOnce(keyless, cfg());

			assert.deepStrictEqual(trace.constructed, []);
		});
	});

	describe('mailbox deduplication', () => {
		const mailbox = (over: Partial<TenantInviteConfig>) => cfg(over);
		const desiredMailboxesOf = (configs: TenantInviteConfig[]) => desiredMailboxes(configs, KEY);
		const mailboxTenantsOf = (configs: TenantInviteConfig[]) => mailboxTenants(configs, KEY);

		it('collapses tenants sharing one mailbox into a single poller', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1, tenantId: 1 }),
				mailbox({ id: 2, tenantId: 2 }),
				mailbox({ id: 3, tenantId: 3 })
			]);

			assert.strictEqual(desired.size, 1, 'racing pollers on one inbox consume each others replies');
		});

		it('looks a reply up among the meetings of the mailbox\'s tenants only', async () => {
			const asked: unknown[] = [];
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const base = app() as any;
			const recording = {
				...base,
				service: (name: string) => (name === 'meetings'
					? { find: async (params: { query: { tenantId: unknown } }) => {
						asked.push(params.query.tenantId);

						return [];
					} }
					: base.service(name))
			} as Application;

			installImap([ replyMessage(1, 'uid-1@meet.example.edu') ]);
			await pollOnce(recording, cfg({ tenantId: 4 }), [ 4, 9 ]);
			installImap([ replyMessage(1, 'uid-1@meet.example.edu') ]);
			await pollOnce(recording, cfg({ tenantId: 4 }));

			assert.deepStrictEqual(asked, [ { $in: [ 4, 9 ] }, { $in: [ 4 ] } ]);
		});

		it('knows the tenants of each mailbox: those with an enabled, complete configuration for it', () => {
			const tenants = mailboxTenantsOf([
				mailbox({ id: 1, tenantId: 1 }),
				mailbox({ id: 2, tenantId: 2 }),
				mailbox({ id: 3, tenantId: 3, enabled: false }),
				mailbox({ id: 4, tenantId: 4, imapPass: '' }),
				mailbox({ id: 5, tenantId: 5, imapUser: 'other@example.com' })
			]);

			assert.deepStrictEqual([ ...tenants.values() ], [ [ 1, 2 ], [ 5 ] ]);
		});

		it('keeps the first enabled config as the representative', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1, tenantId: 7 }),
				mailbox({ id: 2, tenantId: 8 })
			]);

			assert.strictEqual([ ...desired.values() ][0].tenantId, 7);
		});

		it('separates different hosts, ports and users', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1 }),
				mailbox({ id: 2, imapHost: 'other.example.com' }),
				mailbox({ id: 3, imapPort: 143 }),
				mailbox({ id: 4, imapUser: 'other@example.com' })
			]);

			assert.strictEqual(desired.size, 4);
		});

		it('treats an unset port as 993, so it shares with an explicit 993', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1, imapPort: 993 }),
				mailbox({ id: 2, imapPort: undefined })
			]);

			assert.strictEqual(desired.size, 1);
		});

		it('skips disabled configs and incomplete credentials', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1, enabled: false }),
				mailbox({ id: 2, imapHost: undefined, imapUser: 'a@b.c' }),
				mailbox({ id: 3, imapHost: 'h1.example.com', imapUser: undefined }),
				mailbox({ id: 4, imapHost: 'h2.example.com', imapPass: undefined })
			]);

			assert.strictEqual(desired.size, 0);
		});

		it('gives a config that names the mailbox with another password a poller of its own, outside the mailbox\'s tenants', () => {
			const configs = [
				mailbox({ id: 1, tenantId: 3, imapPass: encrypt('guessed', KEY) }),
				mailbox({ id: 2, tenantId: 1 }),
				mailbox({ id: 3, tenantId: 2 })
			];
			const desired = desiredMailboxesOf(configs);
			const tenants = mailboxTenantsOf(configs);

			assert.deepStrictEqual([ ...desired.values() ].map((c) => c.tenantId), [ 3, 1 ]);
			assert.deepStrictEqual([ ...tenants.values() ], [ [ 3 ], [ 1, 2 ] ]);
		});

		it('separates the TLS modes, with an unset mode as TLS', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1, imapSecure: true }),
				mailbox({ id: 2, imapSecure: undefined }),
				mailbox({ id: 3, imapSecure: false })
			]);

			assert.strictEqual(desired.size, 2);
		});

		it('gives a config whose password cannot be read a poller of its own', () => {
			const configs = [
				mailbox({ id: 1, tenantId: 1 }),
				mailbox({ id: 2, tenantId: 2, imapPass: 'not-a-ciphertext' })
			];

			assert.deepStrictEqual([ ...mailboxTenantsOf(configs).values() ], [ [ 1 ], [ 2 ] ]);
			assert.deepStrictEqual([ ...mailboxTenants(configs, undefined).values() ], [ [ 1 ], [ 2 ] ]);
		});

		it('falls through to the next tenant when the first is disabled', () => {
			const desired = desiredMailboxesOf([
				mailbox({ id: 1, tenantId: 1, enabled: false }),
				mailbox({ id: 2, tenantId: 2 })
			]);

			assert.strictEqual(desired.size, 1);
			assert.strictEqual([ ...desired.values() ][0].tenantId, 2);
		});
	});
});
