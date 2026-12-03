// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in roles.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { roleSchema, roleQuerySchema, roleDataSchema, rolePatchSchema, roleExternalResolver } from './roles.schema';
import { rolePath, roleMethods } from './roles.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notAdmin = { status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin").' };

export const roleDocs: ServiceDoc = {
	path: rolePath,
	methods: roleMethods,
	title: 'Roles',
	description: [
		'A named set of permissions (`permissions`) of one tenant. A room gives roles to users (`roomUserRoles`) and to',
		'groups (`roomGroupRoles`), and gives its default role (`defaultRoleId` of the room, or of the tenant\'s defaults)',
		'to everyone else. Which permissions a role has is kept in `rolePermissions`; responses list them in `permissions`.',
		'',
		'Every user of the tenant can read its roles.'
	].join('\n'),
	schemas: { result: roleSchema, query: roleQuerySchema, create: roleDataSchema, patch: rolePatchSchema },
	externalResolver: roleExternalResolver,
	methodDocs: {
		find: {
			summary: 'List roles',
			description: 'For everyone but super admins the list holds only their own tenant\'s roles, whatever the query asks for.',
			access: {
				superAdmin: 'The roles of all tenants.',
				tenantAdmin: 'Their tenant\'s roles.',
				roomOwner: 'Their tenant\'s roles.',
				user: 'Their tenant\'s roles.'
			},
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a role',
			access: {
				superAdmin: 'Any role.',
				tenantAdmin: 'Their tenant\'s roles.',
				roomOwner: 'Their tenant\'s roles.',
				user: 'Their tenant\'s roles.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such role, or one of another tenant.' } ]
		},
		create: {
			summary: 'Create a role',
			description: 'The new role has no permissions; add them with `rolePermissions`. `tenantId` is required; for a tenant admin or owner it is replaced with their own tenant.',
			access: {
				superAdmin: 'In any tenant.',
				tenantAdmin: 'In their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ { status: 400, when: 'The body does not match the schema.' }, notAuthenticated, notAdmin ]
		},
		patch: {
			summary: 'Change a role',
			description: 'For a tenant admin or owner, a `tenantId` in the body is replaced with their own tenant.',
			access: {
				superAdmin: 'Any role, also moving it to another tenant.',
				tenantAdmin: 'Their tenant\'s roles.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				notAdmin,
				{ status: 404, when: 'No such role, or one of another tenant.' }
			]
		},
		remove: {
			summary: 'Remove a role',
			description: 'Also removes its permissions and the room roles that give it. Refused while a room or the tenant\'s defaults use it as default role.',
			access: {
				superAdmin: 'Any role.',
				tenantAdmin: 'Their tenant\'s roles.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'A room or the tenant\'s defaults use the role as default role.' },
				notAuthenticated,
				{ status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the role belongs to another tenant ("You are not in the same tenant").' },
				{ status: 404, when: 'No such role.' }
			]
		}
	}
};
