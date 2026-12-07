// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in tenants.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	tenantSchema,
	tenantQuerySchema,
	tenantDataSchema,
	tenantPatchSchema,
	tenantExternalResolver
} from './tenants.schema';
import { tenantPath, tenantMethods } from './tenants.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const superAdminOnly = { status: 403, when: 'The caller is not a super admin.' };

export const tenantDocs: ServiceDoc = {
	path: tenantPath,
	methods: tenantMethods,
	title: 'Tenants',
	description: [
		'An organisation on the installation. Rooms, users, roles, groups, meetings and all settings belong to one tenant,',
		'and a tenant\'s admins and owners manage only their own. Which tenant a visitor gets is decided by the host name',
		'they open (`tenantFQDNs`).',
		'',
		'Only super admins create and remove tenants. Every signed-in user can read their own tenant; a user without a tenant reads none.'
	].join('\n'),
	schemas: {
		result: tenantSchema,
		query: tenantQuerySchema,
		create: tenantDataSchema,
		patch: tenantPatchSchema
	},
	externalResolver: tenantExternalResolver,
	methodDocs: {
		find: {
			summary: 'List tenants',
			description: 'For everyone but super admins the list holds only their own tenant, whatever the query asks for.',
			access: {
				superAdmin: 'All tenants.',
				tenantAdmin: 'Their own tenant.',
				roomOwner: 'Their own tenant.',
				user: 'Their own tenant.'
			},
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a tenant',
			access: {
				superAdmin: 'Any tenant.',
				tenantAdmin: 'Their own tenant.',
				roomOwner: 'Their own tenant.',
				user: 'Their own tenant.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such tenant, or not the caller\'s own.' } ]
		},
		create: {
			summary: 'Create a tenant',
			description: 'The new tenant has no host name, sign-in or defaults yet; add them with `tenantFQDNs`, `tenantOAuths` and `defaults`.',
			access: {
				superAdmin: 'Yes.',
				tenantAdmin: 'None.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				superAdminOnly
			]
		},
		patch: {
			summary: 'Change a tenant',
			description: [
				'Changes the fields that are sent.',
				'',
				'Only a super admin changes `allowedMediaNodeRegions`. A tenant admin may send it unchanged (the admin UI sends',
				'it with every save); the order does not matter, and empty is the same as not set.'
			].join('\n'),
			access: {
				superAdmin: 'Any field of any tenant.',
				tenantAdmin: 'Their own tenant, any field but `allowedMediaNodeRegions`.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{ status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), names another tenant ("You can only modify your own tenant."), or is no super admin and changes `allowedMediaNodeRegions` ("Only a super admin can change the media node regions."). Nothing is changed then.' },
				{ status: 404, when: 'No such tenant.' }
			]
		},
		remove: {
			summary: 'Remove a tenant',
			description: [
				'Removes the tenant and, in the same step, everything that belongs to it: its users (super admins who belong to',
				'it too), rooms, roles, groups, meetings, defaults, rules, host names, sign-in, invitation mail settings,',
				'bot credentials, admins and owners. This cannot be undone.',
				'',
				'It is refused while something in another tenant still refers to one of its users: a room they created there, or a meeting they organise or are invited to.'
			].join('\n'),
			access: {
				superAdmin: 'Any tenant.',
				tenantAdmin: 'None.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'Something in another tenant still refers to one of the tenant\'s users. Nothing is removed.' },
				notAuthenticated,
				superAdminOnly,
				{ status: 404, when: 'No such tenant.' }
			]
		}
	}
};
