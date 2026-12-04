import assert from 'assert';
import net from 'net';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';

import { encrypt } from '../../src/invites/crypto';
import { describeFailure, testInviteConfig } from '../../src/invites/tester';
import { closeAllSenders, sendInviteEmail } from '../../src/invites/sender';
import { pollOnce } from '../../src/invites/replyPoller';
import { imapConnection, mailHostProblem, smtpConnection } from '../../src/invites/mailEgress';
import { checkMailServers } from '../../src/services/tenantInviteConfigs/tenantInviteConfigs';
import type { Application, HookContext } from '../../src/declarations';
import type { Meeting } from '../../src/services/meetings/meetings.schema';
import type { MeetingAttendee } from '../../src/services/meetingAttendees/meetingAttendees.schema';
import type { TenantInviteConfig } from '../../src/services/tenantInviteConfigs/tenantInviteConfigs.schema';
import { logger } from '../../src/logger';

const KEY = 'c'.repeat(64);

// A listener on loopback that counts connections and speaks just enough SMTP (no STARTTLS)
// or IMAP for a client to get to the point where it would log in.
const listen = async (protocol: 'smtp' | 'imap') => {
	const seen = { connections: 0, lines: [] as string[] };
	const sockets = new Set<net.Socket>();
	const server = net.createServer((socket) => {
		seen.connections++;
		sockets.add(socket);
		socket.on('close', () => sockets.delete(socket));
		socket.on('error', () => undefined);
		socket.write(protocol === 'smtp' ? '220 test ESMTP\r\n' : '* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] ready\r\n');
		let buffer = '';

		socket.on('data', (chunk) => {
			buffer += chunk.toString();
			let end: number;

			while ((end = buffer.indexOf('\r\n')) >= 0) {
				const line = buffer.slice(0, end);

				buffer = buffer.slice(end + 2);
				seen.lines.push(line);
				if (protocol === 'smtp') {
					if (/^EHLO/i.test(line)) socket.write('250-test\r\n250 AUTH PLAIN\r\n');
					else if (/^AUTH/i.test(line)) socket.write('235 ok\r\n');
					else if (/^STARTTLS/i.test(line)) socket.write('454 TLS not available\r\n');
					else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
					else socket.write('250 ok\r\n');
				} else {
					const [ tag, command ] = line.split(' ');

					if (/^CAPABILITY$/i.test(command)) socket.write(`* CAPABILITY IMAP4rev1 AUTH=PLAIN\r\n${tag} OK done\r\n`);
					else if (/^LOGOUT$/i.test(command)) socket.end(`* BYE\r\n${tag} OK bye\r\n`);
					else socket.write(`${tag} OK done\r\n`);
				}
			}
		});
	});

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

	return { seen,
		port: (server.address() as net.AddressInfo).port,
		close: () => new Promise((resolve) => {
			sockets.forEach((s) => s.destroy());
			server.close(resolve);
		}) };
};

const appWith = (config: TenantInviteConfig | undefined, privateHosts: string[] = []): Application => ({
	get: (k: string) => (k === 'invites' ? { encryptionKey: KEY, privateHosts } : undefined),
	service: (name: string) => {
		if (name === 'tenantInviteConfigs') return { find: async () => (config ? [ config ] : []) };
		if (name === 'tenantFQDNs') return { find: async () => [] };
		if (name === 'meetingAttendees') return { patch: async () => ({}) };
		throw new Error(`unexpected service ${name}`);
	}
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
}) as any as Application;

const config = (over: Partial<TenantInviteConfig> = {}): TenantInviteConfig => ({
	id: 1,
	tenantId: 1,
	enabled: true,
	organizerAddress: 'invitation@example.com',
	smtpHost: 'localhost',
	smtpPort: 25,
	smtpSecure: false,
	smtpUser: 'invitation@example.com',
	smtpPass: encrypt('secret', KEY),
	createdAt: 0,
	updatedAt: 0,
	...over
});

const send = (app: Application, tenantConfig: TenantInviteConfig) => sendInviteEmail(app, {
	method: 'REQUEST',
	meeting: { id: 1, uid: 'u@example.com', sequence: 0, status: 'CONFIRMED', title: 'T', startsAt: Date.UTC(2026, 8, 10, 10), endsAt: Date.UTC(2026, 8, 10, 11), timezone: 'UTC', locale: 'en' } as unknown as Meeting,
	attendee: { id: 1, email: 'guest@example.org' } as unknown as MeetingAttendee,
	allAttendees: [],
	tenantConfig,
	roomName: 'room'
});

describe('invite mail servers on the server\'s own networks', () => {
	let smtp: Awaited<ReturnType<typeof listen>>;
	let imap: Awaited<ReturnType<typeof listen>>;

	before(async () => {
		logger.transports.forEach((t) => (t.silent = true));
		smtp = await listen('smtp');
		imap = await listen('imap');
	});
	after(async () => {
		logger.transports.forEach((t) => (t.silent = false));
		closeAllSenders();
		await smtp.close();
		await imap.close();
	});
	beforeEach(() => {
		closeAllSenders();
		smtp.seen.connections = 0;
		smtp.seen.lines = [];
		imap.seen.connections = 0;
		imap.seen.lines = [];
	});

	for (const [ host, secure ] of [ [ 'localhost', false ], [ 'localhost', true ], [ '127.0.0.1', false ], [ '127.0.0.1', true ], [ '::ffff:127.0.0.1', true ], [ '[::1]', false ] ] as const) {
		it(`the test makes no connection to ${host} (TLS ${secure ? 'from the start' : 'by STARTTLS'}), and says only that it is not allowed`, async () => {
			const app = appWith(config({ smtpHost: host, smtpPort: smtp.port, smtpSecure: secure, imapHost: host, imapPort: imap.port, imapSecure: secure, imapUser: 'u', imapPass: encrypt('secret', KEY) }));
			const result = await testInviteConfig(app, 1);

			assert.strictEqual(smtp.seen.connections, 0);
			assert.strictEqual(imap.seen.connections, 0);
			assert.deepStrictEqual(result.smtp, { ok: false, error: 'The server is on a private or local network, which is not allowed' });
			assert.deepStrictEqual(result.imap, { ok: false, error: 'The server is on a private or local network, which is not allowed' });
		});
	}

	it('the pooled sender makes no connection to such a server', async () => {
		await send(appWith(undefined), config({ smtpPort: smtp.port }));
		await send(appWith(undefined), config({ smtpPort: smtp.port, smtpSecure: true }));
		await send(appWith(undefined), config({ smtpHost: '127.0.0.1', smtpPort: smtp.port }));
		await send(appWith(undefined), config({ smtpHost: '127.0.0.1', smtpPort: smtp.port, smtpSecure: true }));

		assert.strictEqual(smtp.seen.connections, 0);
	});

	it('the reply poller makes no connection to such a server', async () => {
		const cfg = config({ imapHost: 'localhost', imapPort: imap.port, imapSecure: false, imapUser: 'u', imapPass: encrypt('secret', KEY) });

		await pollOnce(appWith(undefined), cfg);
		await pollOnce(appWith(undefined), { ...cfg, imapSecure: true });
		await pollOnce(appWith(undefined), { ...cfg, imapSecure: undefined });
		await pollOnce(appWith(undefined), { ...cfg, imapHost: '127.0.0.1' });
		await pollOnce(appWith(undefined), { ...cfg, imapHost: '127.0.0.1', imapSecure: true });

		assert.strictEqual(imap.seen.connections, 0);
	});

	it('a server the operator allows is used, also without TLS', async () => {
		const cfg = config({ smtpPort: smtp.port, imapHost: 'localhost', imapPort: imap.port, imapSecure: false, imapUser: 'u', imapPass: encrypt('secret', KEY) });
		const app = appWith(cfg, [ 'localhost' ]);
		const result = await testInviteConfig(app, 1);

		assert.deepStrictEqual(result.smtp, { ok: true });
		assert.ok(smtp.seen.lines.some((l) => /^AUTH PLAIN/.test(l)));
		assert.ok(imap.seen.connections > 0);

		smtp.seen.connections = 0;
		await send(app, cfg);
		assert.strictEqual(smtp.seen.connections, 1);
	});

	it('elsewhere the password goes only over TLS', () => {
		const app = appWith(undefined);

		assert.strictEqual(smtpConnection(app, 'smtp.example.com', false).requireTLS, true);
		assert.strictEqual(smtpConnection(app, 'smtp.example.com', true).requireTLS, false);
		assert.strictEqual(imapConnection(app, 'imap.example.com', false).doSTARTTLS, true);
		assert.strictEqual(imapConnection(app, 'imap.example.com', true).doSTARTTLS, undefined);
		assert.ok(imapConnection(app, 'imap.example.com', true).tls?.lookup);
	});

	it('imapflow sends no password to a server without STARTTLS when TLS is required', async () => {
		// The lookup option goes in with tls; doSTARTTLS must still hold on that connection.
		const client = new ImapFlow({
			host: 'localhost',
			port: imap.port,
			secure: false,
			auth: { user: 'u', pass: 'secret' },
			logger: false,
			...imapConnection(appWith(undefined, [ 'localhost' ]), 'localhost', false),
			doSTARTTLS: true
		});

		client.on('error', () => undefined);
		await assert.rejects(client.connect());
		assert.strictEqual(imap.seen.connections, 1);
		assert.ok(!imap.seen.lines.some((l) => /\b(LOGIN|AUTHENTICATE)\b/i.test(l)), imap.seen.lines.join('|'));
	});

	it('nodemailer sends no password to a server without STARTTLS when TLS is required', async () => {
		// The getSocket hook hands nodemailer a plain socket; requireTLS must still hold on it.
		const transporter = nodemailer.createTransport({
			host: 'localhost',
			port: smtp.port,
			secure: false,
			auth: { user: 'u', pass: 'secret' },
			...smtpConnection(appWith(undefined, [ 'localhost' ]), 'localhost', false),
			requireTLS: true
		});

		await assert.rejects(transporter.verify());
		assert.strictEqual(smtp.seen.connections, 1);
		assert.ok(!smtp.seen.lines.some((l) => /^AUTH/.test(l)), smtp.seen.lines.join('|'));
	});

	it('a failure is told in fixed words, never in the server\'s', () => {
		const leaky = Object.assign(new Error('530 secret banner 10.0.0.5:5432'), { responseText: 'banner', response: 'banner', code: 'EPROTOCOL' });

		assert.strictEqual(describeFailure(leaky), 'The test failed; the server log has the details');
		assert.strictEqual(describeFailure(Object.assign(new Error('x'), { code: 'EAUTH' })), 'The server refused the user name or password');
		assert.strictEqual(describeFailure(Object.assign(new Error('x'), { authenticationFailed: true })), 'The server refused the user name or password');
		assert.strictEqual(describeFailure(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })), 'No connection to the server could be made');
	});

	it('refuses a server on its own networks when saved, unless allowed', async () => {
		assert.match(await mailHostProblem(appWith(undefined), 'localhost') ?? '', /private or local/);
		assert.match(await mailHostProblem(appWith(undefined), '10.1.2.3') ?? '', /private or local/);
		assert.strictEqual(await mailHostProblem(appWith(undefined), '192.0.2.1'), undefined);
		assert.strictEqual(await mailHostProblem(appWith(undefined, [ 'LOCALHOST' ]), 'localhost'), undefined);
	});
});

describe('the invite passwords stay with their server', () => {
	const stored = {
		id: 4,
		tenantId: 1,
		enabled: 1,
		smtpHost: 'smtp.example.com',
		smtpPort: 587,
		smtpSecure: 0,
		smtpUser: 'u',
		smtpPass: 'cipher',
		imapHost: 'imap.example.com',
		imapPort: null,
		imapSecure: null,
		imapUser: 'u',
		imapPass: 'cipher'
	};
	const context = (data: Record<string, unknown>, method = 'patch', row: Record<string, unknown> = stored) => ({
		method,
		id: method === 'patch' ? 4 : undefined,
		data,
		params: { query: { tenantId: 1 } },
		app: {
			get: (k: string) => (k === 'invites' ? { privateHosts: [ 'relay.internal' ] } : undefined),
			service: () => ({ get: async () => row })
		}
	}) as unknown as HookContext;

	it('accepts the form sent back unchanged, in the types either database returns', async () => {
		await checkMailServers(context({ smtpHost: 'SMTP.example.com ', smtpPort: '587', smtpSecure: false, imapHost: 'imap.example.com', imapPort: 993, imapSecure: true, enabled: true }));
	});

	it('refuses a new server, port or TLS mode without the password', async () => {
		await assert.rejects(checkMailServers(context({ smtpHost: 'mail.example.org' })), /SMTP password again/);
		await assert.rejects(checkMailServers(context({ smtpPort: 2525 })), /SMTP password again/);
		await assert.rejects(checkMailServers(context({ smtpSecure: true })), /SMTP password again/);
		await assert.rejects(checkMailServers(context({ imapHost: 'mail.example.org' })), /IMAP password again/);
		await assert.rejects(checkMailServers(context({ imapPort: 143 })), /IMAP password again/);
	});

	it('accepts a new server with its password', async () => {
		await checkMailServers(context({ smtpHost: 'mail.example.org', smtpPass: 'new' }));
		await checkMailServers(context({ imapHost: 'mail.example.org', imapPass: 'new' }));
	});

	it('lets IMAP be switched off, and counts a server set later as a change', async () => {
		await checkMailServers(context({ imapHost: '' }));
		await assert.rejects(checkMailServers(context({ imapHost: 'mail.example.org' }, 'patch', { ...stored, imapHost: '' })), /IMAP password again/);
	});

	it('refuses a server on its own networks on create and patch, unless the operator allows it', async () => {
		await assert.rejects(checkMailServers(context({ smtpHost: '127.0.0.1', smtpPass: 'x' }, 'create', {})), /private or local/);
		await assert.rejects(checkMailServers(context({ imapHost: 'localhost', imapPass: 'x' })), /private or local/);
		await checkMailServers(context({ smtpHost: 'relay.internal', smtpPass: 'x' }));
	});
});
