// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in groups.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { groupSchema, groupQuerySchema, groupDataSchema, groupPatchSchema, groupExternalResolver } from './groups.schema';
import { groupPath, groupMethods } from './groups.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notAdmin = { status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin").' };

export const groupDocs: ServiceDoc = {
	path: groupPath,
	methods: groupMethods,
	title: 'Groups',
	description: [
		'Users of a tenant put together, so that a room can give them a role at once (`roomGroupRoles`). Members are kept',
		'in `groupUsers`; a tenant\'s rules (`rules`) can also add users when they sign in.',
		'',
		'Every user of the tenant can read its groups.'
	].join('\n'),
	schemas: { result: groupSchema, query: groupQuerySchema, create: groupDataSchema, patch: groupPatchSchema },
	externalResolver: groupExternalResolver,
	methodDocs: {
		find: {
			summary: 'List groups',
			description: 'For everyone but super admins the list holds only their own tenant\'s groups, whatever the query asks for.',
			access: {
				superAdmin: 'The groups of all tenants.',
				tenantAdmin: 'Their tenant\'s groups.',
				roomOwner: 'Their tenant\'s groups.',
				user: 'Their tenant\'s groups.'
			},
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a group',
			access: {
				superAdmin: 'Any group.',
				tenantAdmin: 'Their tenant\'s groups.',
				roomOwner: 'Their tenant\'s groups.',
				user: 'Their tenant\'s groups.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such group, or one of another tenant.' } ]
		},
		create: {
			summary: 'Create a group',
			description: '`name` and `tenantId` are required; for a tenant admin or owner, `tenantId` is replaced with their own tenant.',
			access: {
				superAdmin: 'In any tenant.',
				tenantAdmin: 'In their tenant.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [ { status: 400, when: 'The body does not match the schema.' }, notAuthenticated, notAdmin ]
		},
		patch: {
			summary: 'Change a group',
			description: 'For a tenant admin or owner, a `tenantId` in the body is replaced with their own tenant.',
			access: {
				superAdmin: 'Any group, also moving it to another tenant.',
				tenantAdmin: 'Their tenant\'s groups.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				notAdmin,
				{ status: 404, when: 'No such group, or one of another tenant.' }
			]
		},
		remove: {
			summary: 'Remove a group',
			description: 'Also removes its memberships and the room roles given to it.',
			access: {
				superAdmin: 'Any group.',
				tenantAdmin: 'Their tenant\'s groups.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				{ status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the group belongs to another tenant ("You are not in the same tenant").' },
				{ status: 404, when: 'No such group.' }
			]
		}
	}
};
