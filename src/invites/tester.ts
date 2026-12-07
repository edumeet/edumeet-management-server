import { BadRequest, NotFound } from '@feathersjs/errors';
import nodemailer from 'nodemailer';
import { ImapFlow } from 'imapflow';
import type { Application } from '../declarations';
import type { TenantInviteConfig } from '../services/tenantInviteConfigs/tenantInviteConfigs.schema';
import { decrypt } from './crypto';
import { imapConnection, smtpConnection } from './mailEgress';
import { logger } from '../logger';

export interface TestSide {
	ok: boolean;
	error?: string;
}

export interface TestResult {
	smtp: TestSide;
	imap?: TestSide;
}

const CONNECTION_TIMEOUT_MS = 10000;

// The answer names what went wrong from a fixed list and never passes on what the other end
// sent: the host is the tenant admin's choice, and its words or the kind of network error
// would tell them about hosts and ports they cannot reach otherwise. The details go to the log.
const TLS_CODE = /^(ETLS|EREQUIRETLS|ERR_TLS_|ERR_SSL_|CERT_|UNABLE_TO_|DEPTH_ZERO_|SELF_SIGNED_|HOSTNAME_MISMATCH|UPGRADE_TIMEOUT|STARTTLS_)/;
const TIMEOUT_CODE = /^(ETIMEDOUT|ETIMEOUT|CONNECT_TIMEOUT|GREETING_TIMEOUT)$/;

export const describeFailure = (err: unknown): string => {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const e = (err ?? {}) as any;
	const code = String(e.code ?? '');

	if (code === 'EINCOMPLETE') return 'The user name or password is empty';
	if (code === 'EMAILHOST' || e.ownNetwork) return 'The server is on a private or local network, which is not allowed';
	if (e.authenticationFailed || code === 'EAUTH') return 'The server refused the user name or password';
	if (e.tlsFailed || TLS_CODE.test(code)) return 'No secure connection (TLS or STARTTLS) could be made';
	if (TIMEOUT_CODE.test(code)) return 'The server did not answer in time';
	if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EDNS') return 'The server name could not be resolved';
	if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH' || code === 'ENETUNREACH' || code === 'ECONNECTION')
		return 'No connection to the server could be made';

	return 'The test failed; the server log has the details';
};

const loadConfig = async (app: Application, tenantId: number): Promise<TenantInviteConfig> => {
	const res = await app.service('tenantInviteConfigs').find({
		paginate: false,
		query: { tenantId }
	});
	const list = Array.isArray(res) ? res : (res as { data: unknown[] }).data;
	const cfg = (list as TenantInviteConfig[])[0];

	if (!cfg) throw new NotFound('No invitation settings for this tenant');

	return cfg;
};

export const testInviteConfig = async (app: Application, tenantId: number): Promise<TestResult> => {
	const cfg = await loadConfig(app, tenantId);
	const invites = app.get('invites');

	if (!invites?.encryptionKey)
		throw new BadRequest('invites.encryptionKey is not configured on this server');

	const result: TestResult = { smtp: { ok: false } };

	// SMTP: nodemailer.verify() opens connection + authenticates + closes.
	try {
		const transporter = nodemailer.createTransport({
			host: cfg.smtpHost,
			port: cfg.smtpPort,
			secure: cfg.smtpSecure,
			...smtpConnection(app, cfg.smtpHost, Boolean(cfg.smtpSecure)),
			auth: {
				user: cfg.smtpUser,
				pass: cfg.smtpPass ? decrypt(cfg.smtpPass, invites.encryptionKey) : ''
			},
			connectionTimeout: CONNECTION_TIMEOUT_MS,
			greetingTimeout: CONNECTION_TIMEOUT_MS,
			socketTimeout: CONNECTION_TIMEOUT_MS
		});

		await transporter.verify();
		transporter.close();
		result.smtp = { ok: true };
	} catch (err) {
		logger.warn(`[invites/tester] tenant ${tenantId} SMTP test failed:`, err);
		result.smtp = { ok: false, error: describeFailure(err) };
	}

	// IMAP: only tested when a host is configured (IMAP is optional in v1).
	if (cfg.imapHost) {
		let client: ImapFlow | undefined;

		try {
			if (!cfg.imapUser || !cfg.imapPass)
				throw Object.assign(new Error('IMAP user or password is empty'), { code: 'EINCOMPLETE' });
			client = new ImapFlow({
				host: cfg.imapHost,
				port: cfg.imapPort ?? 993,
				secure: cfg.imapSecure ?? true,
				...imapConnection(app, cfg.imapHost, Boolean(cfg.imapSecure ?? true)),
				connectionTimeout: CONNECTION_TIMEOUT_MS,
				greetingTimeout: CONNECTION_TIMEOUT_MS,
				socketTimeout: CONNECTION_TIMEOUT_MS,
				auth: {
					user: cfg.imapUser,
					pass: decrypt(cfg.imapPass, invites.encryptionKey)
				},
				logger: false
			});
			// Swallow async socket errors so they don't crash the process
			client.on('error', () => { /* no-op */ });
			await client.connect();
			result.imap = { ok: true };
		} catch (err) {
			// imapflow's message is a generic "Command failed"; the server's words are in
			// responseText and serverResponseCode, for the log.
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const e = err as any;

			logger.warn(`[invites/tester] tenant ${tenantId} IMAP test failed: ${e?.responseText || e?.response || e?.message || String(err)}${e?.serverResponseCode ? ` [${e.serverResponseCode}]` : ''}`);
			result.imap = { ok: false, error: describeFailure(err) };
		} finally {
			if (client) {
				try { await client.logout(); } catch { /* noop */ }
			}
		}
	}

	return result;
};
