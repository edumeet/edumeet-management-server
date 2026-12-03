// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in groupUsers.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { groupUserSchema, groupUserQuerySchema, groupUserDataSchema, groupUserExternalResolver } from './groupUsers.schema';
import { groupUserPath, groupUserMethods } from './groupUsers.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };

export const groupUserDocs: ServiceDoc = {
	path: groupUserPath,
	methods: groupUserMethods,
	title: 'Group members',
	description: 'Who is in a group: one entry per group and user, both of the same tenant. There is no patch.',
	schemas: { result: groupUserSchema, query: groupUserQuerySchema, create: groupUserDataSchema },
	externalResolver: groupUserExternalResolver,
	methodDocs: {
		find: {
			summary: 'List group members',
			description: 'For everyone but super admins the list holds only members of their own tenant\'s groups.',
			access: {
				superAdmin: 'The members of all groups.',
				tenantAdmin: 'Those of their tenant\'s groups.',
				roomOwner: 'Those of their tenant\'s groups.',
				user: 'Those of their tenant\'s groups.'
			},
			errors: [ { status: 400, when: 'The query names a group of another tenant ("Error resolving data").' }, notAuthenticated ]
		},
		get: {
			summary: 'Get a group membership',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s groups.',
				roomOwner: 'Those of their tenant\'s groups.',
				user: 'Those of their tenant\'s groups.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of a group of another tenant.' } ]
		},
		create: {
			summary: 'Add a user to a group',
			access: {
				superAdmin: 'Any group.',
				tenantAdmin: 'Users of their tenant to their tenant\'s groups.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{
					status: 403,
					when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the user is of another tenant ("The user must belong to your tenant"), or group and user are of different tenants.'
				}
			]
		},
		remove: {
			summary: 'Take a user out of a group',
			description: 'One entry per request.',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s groups.',
				roomOwner: 'Their own membership.',
				user: 'Their own membership.'
			},
			errors: [
				notAuthenticated,
				{ status: 403, when: 'The entry is someone else\'s and the caller is not an admin of the group\'s tenant ("You can only remove your own membership").' },
				{ status: 404, when: 'No such entry.' }
			]
		}
	}
};
