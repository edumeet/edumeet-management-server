import { authenticate } from '@feathersjs/authentication';
import { hooks as schemaHooks } from '@feathersjs/schema';

import {
	tenantInviteConfigDataValidator,
	tenantInviteConfigPatchValidator,
	tenantInviteConfigQueryValidator,
	tenantInviteConfigResolver,
	tenantInviteConfigExternalResolver,
	tenantInviteConfigDataResolver,
	tenantInviteConfigPatchResolver,
	tenantInviteConfigQueryResolver
} from './tenantInviteConfigs.schema';

import type { Application, HookContext } from '../../declarations';
import { TenantInviteConfigService, getOptions } from './tenantInviteConfigs.class';
import { tenantInviteConfigPath, tenantInviteConfigMethods } from './tenantInviteConfigs.shared';
import { isTenantAdmin } from '../../hooks/isTenantAdmin';
import { iff } from 'feathers-hooks-common';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';
import { BadRequest } from '@feathersjs/errors';
import { mailHostProblem } from '../../invites/mailEgress';

export * from './tenantInviteConfigs.class';
export * from './tenantInviteConfigs.schema';

// When a tenant turns invites ON, the minimum needed to actually send is an organizer
// address + a usable SMTP account. Without this guard a config can be saved as enabled=true
// while incomplete, the Meetings UI then shows, and every dispatch silently no-ops.
// Runs BEFORE resolveData so context.data.smtpPass is still plaintext (we check whether a
// password was supplied; for patches an already-stored encrypted password counts).
const validateInviteConfigComplete = async (context: HookContext): Promise<HookContext> => {
	const data = (context.data ?? {}) as Record<string, unknown>;

	// For patch, merge incoming over the stored row so a partial update is validated as a whole.
	let existing: Record<string, unknown> = {};

	if (context.method === 'patch' && context.id != null) {
		// Only the row the patch itself will reach: the query is limited to the caller's tenant
		// by now. A row of another tenant is not found here, as it is not found by the patch,
		// so the answer says nothing about it.
		const { tenantId } = context.params.query ?? {};

		existing = await context.app.service('tenantInviteConfigs').get(context.id, {
			provider: undefined,
			query: tenantId === undefined ? {} : { tenantId }
		}) as Record<string, unknown>;
	}
	const merged = { ...existing, ...data };

	// Only enforce completeness when the effective config is enabled. A stored row has true
	// on PostgreSQL and 1 on MySQL.
	if (!merged.enabled) return context;

	const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
	const missing: string[] = [];

	if (!str(merged.organizerAddress)) missing.push('organizer address');
	if (!str(merged.smtpHost)) missing.push('SMTP host');
	if (!merged.smtpPort) missing.push('SMTP port');
	if (!str(merged.smtpUser)) missing.push('SMTP user');
	// Password is present if the incoming payload carries a non-empty one, OR a password
	// is already stored (existing.smtpPass holds ciphertext). On create, only the former.
	const incomingPass = typeof data.smtpPass === 'string' && data.smtpPass.trim() !== '';
	const storedPass = typeof existing.smtpPass === 'string' && existing.smtpPass !== '';

	if (!incomingPass && !storedPass) missing.push('SMTP password');

	// If an IMAP host is set, IMAP user + password are likewise required to be usable.
	if (str(merged.imapHost)) {
		if (!str(merged.imapUser)) missing.push('IMAP user');
		const incomingImapPass = typeof data.imapPass === 'string' && data.imapPass.trim() !== '';
		const storedImapPass = typeof existing.imapPass === 'string' && existing.imapPass !== '';

		if (!incomingImapPass && !storedImapPass) missing.push('IMAP password');
	}

	if (missing.length > 0)
		throw new BadRequest(`Cannot enable invites: missing ${missing.join(', ')}.`);

	return context;
};

// The rows a patch reaches: the query is limited to the caller's tenant by now.
const storedRow = async (context: HookContext): Promise<Record<string, unknown>> => {
	if (context.method !== 'patch' || context.id == null) return {};

	const { tenantId } = context.params.query ?? {};

	return await context.app.service('tenantInviteConfigs').get(context.id, {
		provider: undefined,
		query: tenantId === undefined ? {} : { tenantId }
	}) as Record<string, unknown>;
};

// Where a password is sent: server, port and TLS mode. A stored row has true or 1, and the
// IMAP port and TLS mode have defaults when empty.
const MAIL_SERVERS = [
	{ name: 'SMTP', host: 'smtpHost', port: 'smtpPort', secure: 'smtpSecure', pass: 'smtpPass', defaultPort: undefined },
	{ name: 'IMAP', host: 'imapHost', port: 'imapPort', secure: 'imapSecure', pass: 'imapPass', defaultPort: 993 }
] as const;

const destination = (row: Record<string, unknown>, side: typeof MAIL_SERVERS[number]): string => [
	String(row[side.host] ?? '').trim()
		.toLowerCase(),
	Number(row[side.port] ?? side.defaultPort ?? 0),
	Boolean(row[side.secure] ?? true)
].join(' ');

const given = (value: unknown): boolean => typeof value === 'string' && value.trim() !== '';

/**
 * The passwords are write only, so they must not go to a server other than the one they were
 * entered for: a change of server, port or TLS mode needs the password again. A server the
 * tenant admin enters must not be on the server's own networks (checked again when connecting).
 * Runs after validation and before resolveData, while a password in the request is plain text.
 */
export const checkMailServers = async (context: HookContext): Promise<HookContext> => {
	const data = (context.data ?? {}) as Record<string, unknown>;
	const existing = await storedRow(context);
	const merged = { ...existing, ...data };

	for (const side of MAIL_SERVERS) {
		if (destination(merged, side) === destination(existing, side)) continue;

		const host = String(merged[side.host] ?? '').trim();

		// Cleared: nothing is sent anywhere, and a server set later counts as a change again.
		if (!host) continue;

		const problem = await mailHostProblem(context.app, host);

		if (problem) throw new BadRequest(`The ${side.name} server ${problem}`);

		if (given(existing[side.pass]) && !given(data[side.pass]))
			throw new BadRequest(`Enter the ${side.name} password again: it is only sent to the server it was entered for`);
	}

	return context;
};

export const tenantInviteConfig = (app: Application) => {
	app.use(tenantInviteConfigPath, new TenantInviteConfigService(getOptions(app)), {
		methods: tenantInviteConfigMethods,
		events: []
	});

	app.service(tenantInviteConfigPath).hooks({
		around: {
			all: [
				authenticate('jwt'),
				schemaHooks.resolveExternal(tenantInviteConfigExternalResolver),
				schemaHooks.resolveResult(tenantInviteConfigResolver)
			]
		},
		before: {
			all: [
				schemaHooks.validateQuery(tenantInviteConfigQueryValidator),
				schemaHooks.resolveQuery(tenantInviteConfigQueryResolver)
			],
			find: [],
			get: [],
			create: [
				iff(notSuperAdmin(), isTenantAdmin),
				schemaHooks.validateData(tenantInviteConfigDataValidator),
				checkMailServers,
				validateInviteConfigComplete,
				schemaHooks.resolveData(tenantInviteConfigDataResolver)
			],
			patch: [
				iff(notSuperAdmin(), isTenantAdmin),
				schemaHooks.validateData(tenantInviteConfigPatchValidator),
				checkMailServers,
				validateInviteConfigComplete,
				schemaHooks.resolveData(tenantInviteConfigPatchResolver)
			],
			remove: [
				iff(notSuperAdmin(), isTenantAdmin)
			]
		},
		after: {
			all: []
		},
		error: {
			all: []
		}
	});
};

declare module '../../declarations' {
	interface ServiceTypes {
		[tenantInviteConfigPath]: TenantInviteConfigService
	}
}
