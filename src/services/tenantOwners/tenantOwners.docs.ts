// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in tenantOwners.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	tenantOwnerSchema,
	tenantOwnerQuerySchema,
	tenantOwnerDataSchema,
	tenantOwnerPatchSchema,
	tenantOwnerExternalResolver
} from './tenantOwners.schema';
import { tenantOwnerPath, tenantOwnerMethods } from './tenantOwners.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notAdmin = { status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin").' };
const refused = {
	status: 403,
	when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or names a user of another tenant ("The user must belong to your tenant").'
};

export const tenantOwnerDocs: ServiceDoc = {
	path: tenantOwnerPath,
	methods: tenantOwnerMethods,
	title: 'Tenant owners',
	description: [
		'Who is an owner of a tenant: one entry per user. Tenant admins and tenant owners have the same rights',
		'in their tenant (owners are the tenant\'s contact); see `tenantAdmins` for the other list. They manage the tenant\'s users, rooms,',
		'roles, groups and settings, and can name further admins and owners from the tenant\'s users.',
		'',
		'A tenant\'s rules (`rules`) can also add users here when they sign in.'
	].join('\n'),
	schemas: {
		result: tenantOwnerSchema,
		query: tenantOwnerQuerySchema,
		create: tenantOwnerDataSchema,
		patch: tenantOwnerPatchSchema
	},
	externalResolver: tenantOwnerExternalResolver,
	methodDocs: {
		find: {
			summary: 'List tenant owners',
			description: 'For tenant admins and owners the list holds only their own tenant\'s entries, whatever the query asks for.',
			access: {
				superAdmin: 'The entries of all tenants.',
				tenantAdmin: 'Their tenant\'s entries.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ notAuthenticated, notAdmin ]
		},
		get: {
			summary: 'Get a tenant owner entry',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Their tenant\'s entries.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				notAdmin,
				{ status: 404, when: 'No such entry, or one of another tenant.' }
			]
		},
		create: {
			summary: 'Make a user a tenant owner',
			description: 'For a tenant admin or owner, a `tenantId` in the body is replaced with their own tenant.',
			access: {
				superAdmin: 'Any user, in any tenant.',
				tenantAdmin: 'Users of their tenant, in their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ { status: 400, when: 'The body does not match the schema.' }, notAuthenticated, refused ]
		},
		patch: {
			summary: 'Change a tenant owner entry',
			description: 'For a tenant admin or owner, a `tenantId` in the body is replaced with their own tenant.',
			access: {
				superAdmin: 'Any entry, also moving it to another tenant.',
				tenantAdmin: 'Their tenant\'s entries, naming users of their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				refused,
				{ status: 404, when: 'No such entry, or one of another tenant.' }
			]
		},
		remove: {
			summary: 'Take a tenant owner away',
			description: 'Removing the last admin and owner of a tenant leaves it to the super admins.',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Their tenant\'s entries, their own included.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				{ status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the entry belongs to another tenant ("You are not in the same tenant").' },
				{ status: 404, when: 'No such entry.' }
			]
		}
	}
};
