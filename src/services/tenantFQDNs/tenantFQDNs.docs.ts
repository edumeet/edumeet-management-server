// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in tenantFQDNs.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	tenantFqdnSchema,
	tenantFqdnQuerySchema,
	tenantFqdnDataSchema,
	tenantFqdnPatchSchema,
	tenantFqdnExternalResolver
} from './tenantFQDNs.schema';
import { tenantFqdnPath, tenantFqdnMethods } from './tenantFQDNs.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const refused = {
	status: 403,
	when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the entry belongs to another tenant ("You are not in the same tenant").'
};
const lookup = 'A lookup of one host name: `fqdn=<host name>`, optionally with `$limit`, and nothing else. The answer holds at most one entry, with `id`, `fqdn` and `tenantId` only.';

export const tenantFqdnDocs: ServiceDoc = {
	path: tenantFqdnPath,
	methods: tenantFqdnMethods,
	title: 'Tenant host names',
	description: [
		'The host names of a tenant. The host name a visitor opens decides their tenant: which sign-in they get, which',
		'rooms the room names refer to, and the address in the tenant\'s invitation links.',
		'',
		'The client, the room server and the stats dashboard look up the tenant of a host name before anyone signs in, so',
		'that one request works without an access token. Listing host names needs one.',
		'',
		'Nothing proves that a tenant owns a host name, so only super admins add one or change it; tenant admins can change the description and remove their own.'
	].join('\n'),
	schemas: {
		result: tenantFqdnSchema,
		query: tenantFqdnQuerySchema,
		create: tenantFqdnDataSchema,
		patch: tenantFqdnPatchSchema
	},
	externalResolver: tenantFqdnExternalResolver,
	methodDocs: {
		find: {
			summary: 'Look up or list host names',
			description: [
				'With `fqdn=<host name>` and no other filter, finds the tenant of that host name, for every caller alike;',
				'any `$limit` counts as 1. Every other query needs an access token and lists only the caller\'s own tenant\'s',
				'host names, except for super admins.'
			].join('\n'),
			anonymous: lookup,
			access: {
				superAdmin: 'All entries, and the lookup.',
				tenantAdmin: 'Their tenant\'s entries, and the lookup of any host name.',
				roomOwner: 'Their tenant\'s entries, and the lookup of any host name.',
				user: 'Their tenant\'s entries, and the lookup of any host name.'
			},
			errors: [ { status: 401, when: 'No valid access token, and the query is not a lookup of one host name.' } ]
		},
		get: {
			summary: 'Get a host name',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Their tenant\'s entries.',
				roomOwner: 'Their tenant\'s entries.',
				user: 'Their tenant\'s entries.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of another tenant.' } ]
		},
		create: {
			summary: 'Add a host name to a tenant',
			description: 'The host name must also point to the installation in DNS, and its certificate must cover it.',
			access: {
				superAdmin: 'For any tenant.',
				tenantAdmin: 'None.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, or the host name already belongs to a tenant.' },
				notAuthenticated,
				{ status: 403, when: 'The caller is not a super admin ("Only a super admin can add a host name to a tenant").' }
			]
		},
		patch: {
			summary: 'Change a host name',
			description: 'Changes the fields that are sent. For a tenant admin, a `tenantId` in the body is ignored.',
			access: {
				superAdmin: 'Any field of any entry, also moving it to another tenant.',
				tenantAdmin: 'The description of their tenant\'s entries; not the host name.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, or a tenant admin sent `fqdn` ("Field fqdn may not be patched.").' },
				notAuthenticated,
				refused,
				{ status: 404, when: 'No such entry.' }
			]
		},
		remove: {
			summary: 'Remove a host name',
			description: 'Visitors of the host name no longer reach the tenant.',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Their tenant\'s entries.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				refused,
				{ status: 404, when: 'No such entry.' }
			]
		}
	}
};
