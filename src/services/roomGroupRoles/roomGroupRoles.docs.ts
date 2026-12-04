// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in roomGroupRoles.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { roomGroupRoleSchema, roomGroupRoleQuerySchema, roomGroupRoleDataSchema, roomGroupRoleExternalResolver } from './roomGroupRoles.schema';
import { roomGroupRolePath, roomGroupRoleMethods } from './roomGroupRoles.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notOwner = { status: 403, when: 'The caller neither owns the room nor is an admin of its tenant ("You are not an owner of this room").' };

export const roomGroupRoleDocs: ServiceDoc = {
	path: roomGroupRolePath,
	methods: roomGroupRoleMethods,
	title: 'Room roles of groups',
	description: [
		'Which role the members of a group get in a room: one entry per room, group and role, all of the room\'s tenant.',
		'There is no patch. Changes reach rooms that are open at once.'
	].join('\n'),
	schemas: { result: roomGroupRoleSchema, query: roomGroupRoleQuerySchema, create: roomGroupRoleDataSchema },
	externalResolver: roomGroupRoleExternalResolver,
	methodDocs: {
		find: {
			summary: 'List room roles of groups',
			description: 'For everyone but super admins the list holds only entries of their own tenant\'s rooms.',
			access: {
				superAdmin: 'The entries of all rooms.',
				tenantAdmin: 'Those of their tenant\'s rooms.',
				roomOwner: 'Those of their tenant\'s rooms, also rooms they do not own.',
				user: 'Those of their tenant\'s rooms.'
			},
			errors: [ { status: 400, when: 'The query names a room of another tenant ("Error resolving data").' }, notAuthenticated ]
		},
		get: {
			summary: 'Get a room roles of group entry',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s rooms.',
				roomOwner: 'Those of their tenant\'s rooms.',
				user: 'Those of their tenant\'s rooms.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of a room of another tenant.' } ]
		},
		create: {
			summary: 'Give a group a role in a room',
			access: {
				superAdmin: 'Any room.',
				tenantAdmin: 'Their tenant\'s rooms.',
				roomOwner: 'The rooms they own.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{ status: 403, when: 'The caller neither owns the room nor is an admin of its tenant ("You are not an owner of this room"), or the group or the role is of another tenant ("groupId must belong to your tenant", "roleId must belong to your tenant").' }
			]
		},
		remove: {
			summary: 'Take a role from a group in a room',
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
