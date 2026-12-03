// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in rooms.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	roomSchema,
	roomQuerySchema,
	roomDataSchema,
	roomDataSuperAdminSchema,
	roomPatchSchema,
	roomExternalResolver
} from './rooms.schema';
import { roomPath, roomMethods } from './rooms.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };

export const roomDocs: ServiceDoc = {
	path: roomPath,
	methods: roomMethods,
	title: 'Rooms',
	description: [
		'A managed room: its name, which settings the room server applies, and who may manage it.',
		'',
		'A room belongs to one tenant. Its owners (`roomOwners`) and the tenant\'s admins manage it.',
		'Optional settings that are not set are left out of responses rather than sent as `null`.'
	].join('\n'),
	schemas: {
		result: roomSchema,
		query: roomQuerySchema,
		create: [
			{ schema: roomDataSchema, for: 'Everyone except super admins. A `tenantId` in the body is ignored; the room is created in the caller\'s tenant.' },
			{ schema: roomDataSuperAdminSchema, for: 'Super admins, who must name the tenant.' }
		],
		patch: roomPatchSchema
	},
	externalResolver: roomExternalResolver,
	methodDocs: {
		find: {
			summary: 'List rooms',
			description: [
				'Returns one page of rooms. Set `ownedOnly=true` to list only the rooms the caller owns, also for tenant admins.',
				'Super admins cannot use `ownedOnly` (the request fails with 422).'
			].join('\n'),
			access: {
				superAdmin: 'All rooms of all tenants.',
				tenantAdmin: 'All rooms of their tenant; with `ownedOnly=true`, only those they own.',
				roomOwner: 'The rooms they own.',
				user: 'An empty page.'
			},
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a room',
			access: {
				superAdmin: 'Any room.',
				tenantAdmin: 'Rooms of their tenant.',
				roomOwner: 'The rooms they own.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The caller is neither a tenant admin nor the owner of any room ("Error resolving data"). Should be a 404.' },
				notAuthenticated,
				{ status: 404, when: 'No such room, or one the caller may not see.' }
			]
		},
		create: {
			summary: 'Create a room',
			description: [
				'The name is stored in lower case. The caller becomes the first owner of the new room.',
				'Settings that are left out get the defaults given in the field descriptions.',
				'',
				'Except for super admins, the tenant\'s room limits apply (see `defaults`): `numberLimit` for the',
				'tenant\'s rooms in all, `managerManagedRoomNumberLimit` for the rooms each tenant admin or owner has',
				'created, `userManagedRoomNumberLimit` for the rooms each other user has created. With a limit of N,',
				'the create of room N + 1 is refused. No value means no limit; `0` means no rooms.'
			].join('\n'),
			access: {
				superAdmin: 'In any tenant (the body must name it). No room limits.',
				tenantAdmin: 'In their tenant, within the tenant\'s limit and the managers\' limit.',
				roomOwner: 'In their tenant, within the tenant\'s limit and the users\' limit.',
				user: 'In their tenant, within the tenant\'s limit and the users\' limit.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, or the tenant already has a room of that name.' },
				notAuthenticated,
				{ status: 403, when: '`defaultRoleId` is a role of another tenant.' },
				{ status: 403, when: 'A room limit is reached: the tenant\'s ("Room limit reached!") or the caller\'s own ("Room limit reached! (for this user)").' }
			]
		},
		patch: {
			summary: 'Change a room',
			description: 'Changes the fields that are sent. Name, tenant, creator and times cannot be changed; sending them is a 400.',
			access: {
				superAdmin: 'Any room.',
				tenantAdmin: 'Rooms of their tenant.',
				roomOwner: 'The rooms they own.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{ status: 403, when: 'Not an owner of the room or an admin of its tenant, or `defaultRoleId` is a role of another tenant.' },
				{ status: 404, when: 'No such room.' }
			]
		},
		remove: {
			summary: 'Delete a room',
			access: {
				superAdmin: 'Any room.',
				tenantAdmin: 'Rooms of their tenant.',
				roomOwner: 'The rooms they own.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				{ status: 403, when: 'Not an owner of the room or an admin of its tenant.' },
				{ status: 404, when: 'No such room.' }
			]
		}
	}
};
