import assert from 'assert';
import { EventEmitter } from 'events';
import nodemailer from 'nodemailer';

import { encrypt } from '../../src/invites/crypto';
import { closeAllSenders } from '../../src/invites/sender';
import { registerMeetingEventHandlers, DISPATCH_DEBOUNCE_MS, beforeMeetingRemoveDispatch, INVITE_SEND_CONCURRENCY, sendQueueCount } from '../../src/invites/dispatcher';
import type { Application, HookContext } from '../../src/declarations';
import { logger } from '../../src/logger';

const KEY = 'f'.repeat(64);
const WAIT_MS = DISPATCH_DEBOUNCE_MS + 300;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Msg { to: { name: string, address: string }; icalEvent?: { method?: string } }

const realCreateTransport = nodemailer.createTransport;
let sent: Msg[] = [];

const installFake = (): void => {
	sent = [];
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(nodemailer as any).createTransport = () => ({
		sendMail: async (msg: Msg) => {
			sent.push(msg); 

			return {}; 
		},
		close: () => undefined
	});
};

// sendMail holds every message until released, so the number built and waiting can be counted.
const installHeldFake = (): { held: () => number, peak: () => number, releaseAll: () => Promise<void> } => {
	sent = [];
	let inFlight = 0;
	let peak = 0;
	const waiting: Array<() => void> = [];

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(nodemailer as any).createTransport = () => ({
		sendMail: (msg: Msg) => new Promise((resolve) => {
			inFlight++;
			peak = Math.max(peak, inFlight);
			waiting.push(() => {
				inFlight--;
				sent.push(msg);
				resolve({});
			});
		}),
		close: () => undefined
	});

	return {
		held: () => waiting.length,
		peak: () => peak,
		releaseAll: async () => {
			while (waiting.length > 0 || sendQueueCount() > 0) {
				waiting.shift()?.();
				await wait(1);
			}
		}
	};
};

const drained = async (): Promise<void> => {
	while (sendQueueCount() > 0) await wait(5);
};

const recipients = (): string[] => sent
	.map((m) => m.to.address)
	.sort();

const inviteConfig = (over: Record<string, unknown> = {}) => ({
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
	createdAt: 0,
	updatedAt: 0,
	...over
});

interface Harness {
	app: Application;
	attendeeEvents: EventEmitter;
	patches: Array<{ id: number, data: Record<string, unknown> }>;
}

const harness = (opts: {
	attendees: Array<Record<string, unknown>>;
	sequence?: number;
	status?: string;
	config?: Record<string, unknown> | null;
}): Harness => {
	const attendeeEvents = new EventEmitter();
	const meetingEvents = new EventEmitter();
	const patches: Array<{ id: number, data: Record<string, unknown> }> = [];
	const meetingRow = {
		id: 1,
		tenantId: 1,
		roomId: 1,
		organizerId: 5,
		uid: 'uid-1@meet.example.edu',
		sequence: opts.sequence ?? 0,
		status: opts.status ?? 'CONFIRMED',
		title: 'Board review',
		description: '',
		startsAt: Date.UTC(2026, 8, 10, 10, 0, 0),
		endsAt: Date.UTC(2026, 8, 10, 11, 0, 0),
		timezone: 'UTC',
		locale: 'en'
	};

	const knex = () => ({ where: () => ({ increment: async () => undefined }) });

	const app = {
		get: (k: string) => {
			if (k === 'postgresqlClient') return knex;
			if (k === 'invites') return { encryptionKey: KEY };

			return undefined;
		},
		service: (name: string) => {
			if (name === 'meetingAttendees') {
				return Object.assign(attendeeEvents, {
					find: async () => opts.attendees,
					patch: async (id: number, data: Record<string, unknown>) => {
						patches.push({ id, data });

						return data;
					}
				});
			}
			if (name === 'meetings') return Object.assign(meetingEvents, { get: async () => meetingRow });
			if (name === 'tenantInviteConfigs') {
				return { find: async () => ('config' in opts && opts.config === null ? [] : [ opts.config ?? inviteConfig() ]) };
			}
			if (name === 'rooms') return { get: async () => ({ name: 'board' }) };
			if (name === 'users') return { get: async () => ({ name: 'Alice Organizer' }) };
			if (name === 'tenants') return { get: async () => ({ name: 'Example University' }) };
			if (name === 'tenantFQDNs') return { find: async () => [ { id: 1, fqdn: 'meet.example.edu' } ] };
			throw new Error(`unexpected service ${name}`);
		}
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} as any as Application;

	registerMeetingEventHandlers(app);

	return { app, attendeeEvents, patches };
};

describe('dispatch filtering', () => {
	before(() => logger.transports.forEach((t) => (t.silent = true)));
	after(() => {
		logger.transports.forEach((t) => (t.silent = false));
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(nodemailer as any).createTransport = realCreateTransport;
	});

	beforeEach(() => {
		closeAllSenders();
		installFake();
	});

	it('mails every attendee who has not been told about this revision', async () => {
		const h = harness({
			sequence: 2,
			attendees: [
				{ id: 1, email: 'a@example.org', lastNotifiedSequence: 1 },
				{ id: 2, email: 'b@example.org', lastNotifiedSequence: -1 }
			]
		});

		h.attendeeEvents.emit('created', { id: 2, meetingId: 1 });
		await wait(WAIT_MS);

		assert.deepStrictEqual(recipients(), [ 'a@example.org', 'b@example.org' ]);
	}).timeout(10000);

	it('skips anyone already notified at the current revision', async () => {
		const h = harness({
			sequence: 2,
			attendees: [
				{ id: 1, email: 'a@example.org', lastNotifiedSequence: 2 },
				{ id: 2, email: 'b@example.org', lastNotifiedSequence: -1 }
			]
		});

		h.attendeeEvents.emit('created', { id: 2, meetingId: 1 });
		await wait(WAIT_MS);

		assert.deepStrictEqual(recipients(), [ 'b@example.org' ], 'an up-to-date guest must not be mailed twice');
	}).timeout(10000);

	it('records the notified revision so the next save does not resend', async () => {
		const h = harness({
			sequence: 2,
			attendees: [ { id: 7, email: 'a@example.org', lastNotifiedSequence: -1 } ]
		});

		h.attendeeEvents.emit('created', { id: 7, meetingId: 1 });
		await wait(WAIT_MS);

		assert.deepStrictEqual(h.patches, [ { id: 7, data: { lastNotifiedSequence: 2 } } ]);
	}).timeout(10000);

	it('sends nothing when the tenant has no invite config', async () => {
		const h = harness({
			config: null,
			attendees: [ { id: 1, email: 'a@example.org', lastNotifiedSequence: -1 } ]
		});

		h.attendeeEvents.emit('created', { id: 1, meetingId: 1 });
		await wait(WAIT_MS);

		assert.deepStrictEqual(sent, []);
	}).timeout(10000);

	it('sends nothing when invites are disabled for the tenant', async () => {
		const h = harness({
			config: inviteConfig({ enabled: false }),
			attendees: [ { id: 1, email: 'a@example.org', lastNotifiedSequence: -1 } ]
		});

		h.attendeeEvents.emit('created', { id: 1, meetingId: 1 });
		await wait(WAIT_MS);

		assert.deepStrictEqual(sent, []);
	}).timeout(10000);

	it('sends a CANCEL rather than a REQUEST for a cancelled meeting', async () => {
		const h = harness({
			sequence: 3,
			status: 'CANCELLED',
			attendees: [ { id: 1, email: 'a@example.org', lastNotifiedSequence: 1 } ]
		});

		h.attendeeEvents.emit('created', { id: 1, meetingId: 1 });
		await wait(WAIT_MS);

		assert.strictEqual(sent.length, 1);
		assert.strictEqual(sent[0].icalEvent?.method, 'CANCEL');
	}).timeout(10000);

	it('cancels to everyone, organizer included, from what it read before the meeting row is deleted', async () => {
		const h = harness({
			sequence: 1,
			attendees: [
				{ id: 1, email: 'organizer@example.org', lastNotifiedSequence: 1, partstat: 'ACCEPTED' },
				{ id: 2, email: 'guest@example.org', lastNotifiedSequence: 1 }
			]
		});

		await beforeMeetingRemoveDispatch({ id: 1, app: h.app } as unknown as HookContext);
		await drained();

		assert.deepStrictEqual(recipients(), [ 'guest@example.org', 'organizer@example.org' ]);
		assert.ok(sent.every((m) => m.icalEvent?.method === 'CANCEL'));
	});

	it('does not wait for the CANCELs of a removed meeting, and builds only a few at a time, also for meetings removed together', async () => {
		const mail = installHeldFake();
		const attendees = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, email: `guest${i}@example.org`, lastNotifiedSequence: 1 }));
		const h = harness({ sequence: 1, attendees });

		await Promise.all([ 1, 2, 3 ].map(() => beforeMeetingRemoveDispatch({ id: 1, app: h.app } as unknown as HookContext)));

		assert.strictEqual(sent.length, 0, 'the removal must not wait for the mail');
		assert.strictEqual(mail.held(), INVITE_SEND_CONCURRENCY);

		await mail.releaseAll();

		assert.strictEqual(sent.length, 180);
		assert.strictEqual(mail.peak(), INVITE_SEND_CONCURRENCY);
		assert.ok(sent.every((m) => m.icalEvent?.method === 'CANCEL'));
	});

	it('sends the CANCELs to removed attendees through the mailbox, a few at a time', async () => {
		const mail = installHeldFake();
		const h = harness({ sequence: 1, attendees: [ { id: 99, email: 'stays@example.org', lastNotifiedSequence: 5 } ] });

		for (let i = 0; i < 20; i++) h.attendeeEvents.emit('removed', { id: i + 1, meetingId: 1, email: `gone${i}@example.org` });
		await wait(50);

		assert.strictEqual(mail.held(), INVITE_SEND_CONCURRENCY);

		await mail.releaseAll();
		await wait(WAIT_MS);

		assert.strictEqual(mail.peak(), INVITE_SEND_CONCURRENCY);
		assert.deepStrictEqual(recipients(), Array.from({ length: 20 }, (_, i) => `gone${i}@example.org`).sort());
		assert.ok(sent.every((m) => m.icalEvent?.method === 'CANCEL'));
	}).timeout(10000);

	it('ignores a remove hook with no id', async () => {
		const h = harness({ attendees: [ { id: 1, email: 'a@example.org', lastNotifiedSequence: -1 } ] });

		await beforeMeetingRemoveDispatch({ app: h.app } as unknown as HookContext);

		assert.deepStrictEqual(sent, []);
	});
});
