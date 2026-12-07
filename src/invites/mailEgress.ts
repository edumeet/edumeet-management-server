import dns from 'dns';
import net, { isIP } from 'net';
import type { Application } from '../declarations';
import { isOwnNetworkAddress, publicOnlyLookup } from '../auth/oauthEgress';

// A tenant admin chooses the SMTP and IMAP servers. Without limits they could make the
// management server connect to its own host and networks. The check runs when a setting is
// saved, and again on every connection for the address actually connected to, so a name that
// later resolves elsewhere, or a setting stored before the check existed, is covered too.

const bare = (host: unknown): string => String(host ?? '').trim()
	.replace(/^\[|\]$/g, '')
	.toLowerCase();

// Mail servers the operator allows on a private network, for example a relay in the same
// compose project (invites.privateHosts). They are also exempt from the TLS requirement.
export const mailHostAllowed = (app: Application, host: unknown): boolean =>
	((app.get('invites')?.privateHosts as string[] | undefined) ?? []).some((h) => bare(h) === bare(host));

export const NOT_ALLOWED = 'is on a private or local network (an operator can allow it in invites.privateHosts)';

/** What is wrong with a mail server a tenant admin entered, or undefined. */
export const mailHostProblem = async (app: Application, value: unknown): Promise<string | undefined> => {
	const host = bare(value);

	if (!host || mailHostAllowed(app, host)) return undefined;
	if (isIP(host)) return isOwnNetworkAddress(host) ? NOT_ALLOWED : undefined;

	const addresses = await dns.promises.lookup(host, { all: true }).catch(() => []);

	return addresses.some((a) => isOwnNetworkAddress(a.address)) ? NOT_ALLOWED : undefined;
};

export class MailHostNotAllowed extends Error {
	public readonly code = 'EMAILHOST';

	constructor(host: string) {
		super(`${host} ${NOT_ALLOWED}`);
		this.name = 'MailHostNotAllowed';
	}
}

/** Throws for an IP address of the server's own networks; Node does not call lookup for those. */
export const assertMailHost = (app: Application, value: unknown): void => {
	const host = bare(value);

	if (!mailHostAllowed(app, host) && isIP(host) && isOwnNetworkAddress(host)) throw new MailHostNotAllowed(host);
};

const lookupFor = (app: Application, host: unknown): net.LookupFunction | undefined =>
	(mailHostAllowed(app, host) ? undefined : publicOnlyLookup(() => false) as unknown as net.LookupFunction);

interface SocketOptions {
	host?: string;
	port?: number | string;
	connectionTimeout?: number;
}

// eslint-disable-next-line no-unused-vars
type SocketCallback = (err: Error | null, socketOptions?: { connection: net.Socket }) => void;

/**
 * nodemailer's getSocket option: opens the TCP connection with the checked lookup and hands
 * it over. nodemailer then does TLS on it (secure or STARTTLS) with the host name as server
 * name. Used for verify() and for every connection of a pool.
 */
export const mailSocket = (app: Application) => (options: SocketOptions, callback: SocketCallback): void => {
	try {
		assertMailHost(app, options.host);
	} catch (err) {
		setImmediate(() => callback(err as Error));

		return;
	}

	const socket = net.connect({ host: bare(options.host), port: Number(options.port), lookup: lookupFor(app, options.host) });
	let done = false;
	// eslint-disable-next-line prefer-const
	let timer: NodeJS.Timeout;
	const finish = (err?: Error): void => {
		if (done) return;
		done = true;
		clearTimeout(timer);
		socket.removeListener('error', finish);
		if (err) {
			socket.destroy();
			callback(err);
		} else callback(null, { connection: socket });
	};

	timer = setTimeout(() => {
		const err: NodeJS.ErrnoException = new Error('Connection timeout');

		err.code = 'ETIMEDOUT';
		finish(err);
	}, options.connectionTimeout ?? 30000);
	socket.once('connect', () => finish());
	socket.once('error', finish);
};

/** Connection options for nodemailer: checked address, and no password without TLS. */
export const smtpConnection = (app: Application, host: unknown, secure: boolean) => ({
	getSocket: mailSocket(app),
	requireTLS: !secure && !mailHostAllowed(app, host)
});

/**
 * Connection options for ImapFlow, which passes `tls` on to net.connect and tls.connect.
 * Throws for an IP address of the server's own networks.
 */
export const imapConnection = (app: Application, host: unknown, secure: boolean) => {
	assertMailHost(app, host);

	const lookup = lookupFor(app, host);

	return {
		...(lookup ? { tls: { lookup } } : {}),
		...(!secure && !mailHostAllowed(app, host) ? { doSTARTTLS: true } : {})
	};
};
