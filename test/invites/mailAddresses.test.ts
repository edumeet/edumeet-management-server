import assert from 'assert';
import nodemailer from 'nodemailer';
import addressparser from 'nodemailer/lib/addressparser';

import { encrypt } from '../../src/invites/crypto';
import { sendInviteEmail, closeAllSenders } from '../../src/invites/sender';
import type { Application } from '../../src/declarations';
import type { Meeting } from '../../src/services/meetings/meetings.schema';
import type { MeetingAttendee } from '../../src/services/meetingAttendees/meetingAttendees.schema';
import type { TenantInviteConfig } from '../../src/services/tenantInviteConfigs/tenantInviteConfigs.schema';
import { logger } from '../../src/logger';

const KEY = 'c'.repeat(64);
const ORGANIZER = 'invitation@example.com';
const GUEST = 'guest@example.org';

const HOSTILE_NAMES = [
	'Eve" <eve@evil.example>, "x',
	'a, b@evil.example',
	'x; y@evil.example',
	'<z@evil.example>',
	'(comment) w@evil.example',
	'group: g@evil.example;',
	'back\\slash", v@evil.example',
	'line\r\nBcc: bcc@evil.example',
	'@evil.example'
];

interface Composed { envelope: { from: string, to: string[] }, message: Buffer }

const realCreateTransport = nodemailer.createTransport;
let composed: Composed[] = [];

const cfg = (organizerAddress = ORGANIZER): TenantInviteConfig => ({
	id: 1,
	tenantId: 1,
	enabled: true,
	organizerAddress,
	organizerName: 'Invites',
	smtpHost: 'smtp.example.com',
	smtpPort: 465,
	smtpSecure: true,
	smtpUser: ORGANIZER,
	smtpPass: encrypt('secret', KEY),
	createdAt: 0,
	updatedAt: 0
} as unknown as TenantInviteConfig);

const meeting = {
	id: 1,
	roomId: 1,
	tenantId: 1,
	organizerId: 1,
	uid: 'uid-1@meet.example.edu',
	sequence: 0,
	status: 'CONFIRMED',
	title: 'Board review',
	description: '',
	startsAt: Date.UTC(2026, 8, 10, 10, 0, 0),
	endsAt: Date.UTC(2026, 8, 10, 11, 0, 0),
	timezone: 'UTC',
	locale: 'en'
} as unknown as Meeting;

const app = {
	get: (k: string) => (k === 'invites' ? { encryptionKey: KEY } : undefined),
	service: (name: string) => {
		if (name === 'tenantFQDNs') return { find: async () => [ { id: 1, fqdn: 'meet.example.edu' } ] };
		if (name === 'meetingAttendees') return { patch: async () => ({}) };
		throw new Error(`unexpected service ${name}`);
	}
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any as Application;

const send = async (name: string | undefined, organizerUserName: string, tenantName: string, organizerAddress = ORGANIZER): Promise<Composed> => {
	composed = [];
	const attendee = { id: 1, meetingId: 1, email: GUEST, name, lastNotifiedSequence: -1 } as unknown as MeetingAttendee;

	await sendInviteEmail(app, {
		method: 'REQUEST',
		meeting,
		attendee,
		allAttendees: [ attendee ],
		tenantConfig: cfg(organizerAddress),
		roomName: 'board',
		organizerUserName,
		tenantName
	});
	assert.strictEqual(composed.length, 1);

	return composed[0];
};

const headers = (mail: Composed): string => mail.message.toString('utf8').split('\r\n\r\n')[0].replace(/\r\n[ \t]+/g, ' ');
const header = (mail: Composed, key: string): string => headers(mail).split('\r\n')
	.find((line) => line.toLowerCase().startsWith(`${key.toLowerCase()}: `))
	?.slice(key.length + 2) ?? '';

describe('invite mail addresses', () => {
	before(() => {
		logger.transports.forEach((t) => (t.silent = true));
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(nodemailer as any).createTransport = () => {
			const stream = realCreateTransport({ streamTransport: true, buffer: true });

			return {
				sendMail: async (msg: object) => {
					composed.push(await stream.sendMail(msg) as unknown as Composed);

					return {};
				},
				close: () => undefined
			};
		};
	});
	after(() => {
		logger.transports.forEach((t) => (t.silent = false));
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(nodemailer as any).createTransport = realCreateTransport;
		closeAllSenders();
	});
	beforeEach(closeAllSenders);

	it('shows the organizing user, the tenant and the attendee by name', async () => {
		const mail = await send('Guest One', 'Alice Organizer', 'Example University');

		assert.deepStrictEqual(addressparser(header(mail, 'From')), [ { name: 'Alice Organizer via Example University', address: ORGANIZER } ]);
		assert.deepStrictEqual(addressparser(header(mail, 'To')), [ { name: 'Guest One', address: GUEST } ]);
	});

	it('sends to the bare address of an attendee without a name', async () => {
		const mail = await send(undefined, 'Alice Organizer', 'Example University');

		assert.strictEqual(header(mail, 'To'), GUEST);
		assert.deepStrictEqual(mail.envelope.to, [ GUEST ]);
	});

	it('sends to the bare address when the name is the address', async () => {
		const mail = await send('Guest@Example.org ', 'Alice Organizer', 'Example University');

		assert.strictEqual(header(mail, 'To'), GUEST);
	});

	it('sends from the address of a sender address saved with a name, as before', async () => {
		for (const saved of [ `Invites <${ORGANIZER}>`, `<${ORGANIZER}>`, ` ${ORGANIZER} ` ]) {
			const mail = await send('Guest One', 'Alice Organizer', 'Example University', saved);

			assert.strictEqual(mail.envelope.from, ORGANIZER, saved);
			assert.deepStrictEqual(addressparser(header(mail, 'From')), [ { name: 'Alice Organizer via Example University', address: ORGANIZER } ], saved);
		}
	});

	for (const name of HOSTILE_NAMES) {
		it(`keeps one sender and one recipient with the name ${JSON.stringify(name)}`, async () => {
			for (const [ attendeeName, organizerUserName, tenantName ] of [
				[ name, 'Alice Organizer', 'Example University' ],
				[ 'Guest One', name, 'Example University' ],
				[ 'Guest One', 'Alice Organizer', name ]
			]) {
				const mail = await send(attendeeName, organizerUserName, tenantName);
				const from = addressparser(header(mail, 'From'));
				const to = addressparser(header(mail, 'To'));

				assert.strictEqual(mail.envelope.from, ORGANIZER);
				assert.deepStrictEqual(mail.envelope.to, [ GUEST ]);
				assert.deepStrictEqual(from.map((m) => 'address' in m && m.address), [ ORGANIZER ], header(mail, 'From'));
				assert.deepStrictEqual(to.map((m) => 'address' in m && m.address), [ GUEST ], header(mail, 'To'));
				assert.doesNotMatch(headers(mail), /^(Bcc|Cc):/mi);
			}
		});
	}
});
