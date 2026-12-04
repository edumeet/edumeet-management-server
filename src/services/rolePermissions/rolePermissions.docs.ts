// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in rolePermissions.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	rolePermissionSchema,
	rolePermissionQuerySchema,
	rolePermissionDataSchema,
	rolePermissionExternalResolver
} from './rolePermissions.schema';
import { rolePermissionPath, rolePermissionMethods } from './rolePermissions.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const refused = {
	status: 403,
	when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the role belongs to another tenant ("You are not in the same tenant").'
};

export const rolePermissionDocs: ServiceDoc = {
	path: rolePermissionPath,
	methods: rolePermissionMethods,
	title: 'Role permissions',
	description: [
		'Which permissions a role has: one entry per role and permission. To change a role, add and remove entries;',
		'there is no patch. Responses include the permission itself in `permission`.',
		'',
		'A change reaches rooms that are open at once: the room server recomputes the permissions of everyone in them.'
	].join('\n'),
	schemas: { result: rolePermissionSchema, query: rolePermissionQuerySchema, create: rolePermissionDataSchema },
	externalResolver: rolePermissionExternalResolver,
	methodDocs: {
		find: {
			summary: 'List role permissions',
			description: 'For everyone but super admins the list holds only entries of their own tenant\'s roles.',
			access: {
				superAdmin: 'The entries of all roles.',
				tenantAdmin: 'Those of their tenant\'s roles.',
				roomOwner: 'Those of their tenant\'s roles.',
				user: 'Those of their tenant\'s roles.'
			},
			errors: [ { status: 400, when: 'The query names a role of another tenant ("Error resolving data").' }, notAuthenticated ]
		},
		get: {
			summary: 'Get a role permission',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s roles.',
				roomOwner: 'Those of their tenant\'s roles.',
				user: 'Those of their tenant\'s roles.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of a role of another tenant.' } ]
		},
		create: {
			summary: 'Give a role a permission',
			access: {
				superAdmin: 'Any role.',
				tenantAdmin: 'Their tenant\'s roles.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ { status: 400, when: 'The body does not match the schema, or the role has the permission already.' }, notAuthenticated, refused ]
		},
		remove: {
			summary: 'Take a permission from a role',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s roles.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ notAuthenticated, refused, { status: 404, when: 'No such entry.' } ]
		}
	}
};
