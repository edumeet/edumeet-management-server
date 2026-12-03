// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in roomUserRoles.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { roomUserRoleSchema, roomUserRoleQuerySchema, roomUserRoleDataSchema, roomUserRoleExternalResolver } from './roomUserRoles.schema';
import { roomUserRolePath, roomUserRoleMethods } from './roomUserRoles.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notOwner = { status: 403, when: 'The caller neither owns the room nor is an admin of its tenant ("You are not an owner of this room").' };

export const roomUserRoleDocs: ServiceDoc = {
	path: roomUserRolePath,
	methods: roomUserRoleMethods,
	title: 'Room roles of users',
	description: [
		'Which role a user gets in a room: one entry per room, user and role, all of the room\'s tenant. Only the room\'s owners and the tenant\'s admins see these entries.',
		'There is no patch. Changes reach rooms that are open at once.'
	].join('\n'),
	schemas: { result: roomUserRoleSchema, query: roomUserRoleQuerySchema, create: roomUserRoleDataSchema },
	externalResolver: roomUserRoleExternalResolver,
	methodDocs: {
		find: {
			summary: 'List the user roles of a room',
			description: '`roomId` is required, except for super admins.',
			access: {
				superAdmin: 'The entries of all rooms.',
				tenantAdmin: 'Those of their tenant\'s rooms.',
				roomOwner: 'Those of the rooms they own.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'No `roomId` in the query ("roomId is required"), or a room of another tenant ("Error resolving data").' },
				notAuthenticated,
				notOwner
			]
		},
		get: {
			summary: 'Get a room role of a user',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s rooms.',
				roomOwner: 'Those of the rooms they own.',
				user: 'None.'
			},
			errors: [ notAuthenticated, notOwner, { status: 404, when: 'No such entry.' } ]
		},
		create: {
			summary: 'Give a user a role in a room',
			access: {
				superAdmin: 'Any room.',
				tenantAdmin: 'Their tenant\'s rooms.',
				roomOwner: 'The rooms they own.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{ status: 403, when: 'The caller neither owns the room nor is an admin of its tenant ("You are not an owner of this room"), or the user or the role is of another tenant ("userId must belong to your tenant", "roleId must belong to your tenant").' }
			]
		},
		remove: {
			summary: 'Take a role from a user in a room',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s rooms.',
				roomOwner: 'Those of the rooms they own.',
				user: 'None.'
			},
			errors: [ notAuthenticated, notOwner, { status: 404, when: 'No such entry.' } ]
		}
	}
};
