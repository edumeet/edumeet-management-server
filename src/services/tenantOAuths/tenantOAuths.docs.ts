// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in tenantOAuths.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	tenantOAuthSchema,
	tenantOAuthQuerySchema,
	tenantOAuthDataSchema,
	tenantOAuthPatchSchema,
	tenantOAuthExternalResolver
} from './tenantOAuths.schema';
import { tenantOAuthPath, tenantOAuthMethods } from './tenantOAuths.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notAdmin = { status: 500, when: 'The caller is not an admin of a tenant ("Not a tenant admin"). This is a plain error, not a 403.' };

export const tenantOAuthDocs: ServiceDoc = {
	path: tenantOAuthPath,
	methods: tenantOAuthMethods,
	title: 'Tenant sign-in (OAuth)',
	description: [
		'The OpenID Connect / OAuth 2 identity provider a tenant\'s users sign in with. A tenant has at most one.',
		'',
		'Every tenant\'s provider sends its codes to the same callback, so only a super admin sets the provider\'s',
		'addresses (`authorize_url`, `access_url`, `profile_url`, `end_session_endpoint`). A tenant admin manages',
		'the client id, secret, scopes and the other settings. Client id and secret are never returned.',
		'',
		'Changes take effect at once, without a restart. Optional settings that are not set come back as `null`.'
	].join('\n'),
	schemas: {
		result: tenantOAuthSchema,
		query: tenantOAuthQuerySchema,
		create: tenantOAuthDataSchema,
		patch: tenantOAuthPatchSchema
	},
	externalResolver: tenantOAuthExternalResolver,
	methodDocs: {
		find: {
			summary: 'List sign-in configurations',
			access: {
				superAdmin: 'Those of all tenants.',
				tenantAdmin: 'The one of their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ notAuthenticated, notAdmin ]
		},
		get: {
			summary: 'Get a sign-in configuration',
			access: {
				superAdmin: 'Any.',
				tenantAdmin: 'The one of their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of another tenant.' }, notAdmin ]
		},
		create: {
			summary: 'Set up a tenant\'s sign-in',
			description: 'The three provider URLs must be absolute `https://` URLs without user name or password.',
			access: {
				superAdmin: 'For any tenant.',
				tenantAdmin: 'None: refused with 403, because the body sets the provider\'s addresses.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, a URL is not acceptable, or the tenant already has a configuration.' },
				notAuthenticated,
				{ status: 403, when: 'The caller is not a super admin.' },
				notAdmin
			]
		},
		patch: {
			summary: 'Change a tenant\'s sign-in',
			description: [
				'Changes the fields that are sent.',
				'A tenant admin may send the provider\'s addresses only unchanged (the admin UI sends the whole',
				'record back); a different value is refused with 403. Their changes always stay in their own tenant.'
			].join('\n'),
			access: {
				superAdmin: 'Any field of any tenant\'s configuration.',
				tenantAdmin: 'Their tenant\'s configuration, except the provider\'s addresses.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, or a URL is not acceptable.' },
				notAuthenticated,
				{ status: 403, when: 'A tenant admin tried to change a provider address.' },
				{ status: 404, when: 'No such entry, or one of another tenant.' },
				notAdmin
			]
		},
		remove: {
			summary: 'Remove a tenant\'s sign-in',
			description: 'The tenant\'s users can no longer sign in through the provider.',
			access: {
				superAdmin: 'Any.',
				tenantAdmin: 'The one of their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				{ status: 404, when: 'No such entry.' },
				notAdmin,
				{ status: 500, when: 'A tenant admin named an entry of another tenant ("You are not in the same tenant"). This is a plain error, not a 404.' }
			]
		}
	}
};
