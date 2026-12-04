// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in roomOwners.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { roomOwnerSchema, roomOwnerQuerySchema, roomOwnerDataSchema, roomOwnerExternalResolver } from './roomOwners.schema';
import { roomOwnerPath, roomOwnerMethods } from './roomOwners.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notOwner = { status: 403, when: 'The caller neither owns the room nor is an admin of its tenant ("You are not an owner of this room").' };

export const roomOwnerDocs: ServiceDoc = {
	path: roomOwnerPath,
	methods: roomOwnerMethods,
	title: 'Room owners',
	description: [
		'Who owns a room: one entry per room and user, the user of the room\'s tenant. Owners manage the room: its settings, its owners and the roles it gives (`roomUserRoles`, `roomGroupRoles`). In the room they have every permission.',
		'There is no patch. Changes reach rooms that are open at once.'
	].join('\n'),
	schemas: { result: roomOwnerSchema, query: roomOwnerQuerySchema, create: roomOwnerDataSchema },
	externalResolver: roomOwnerExternalResolver,
	methodDocs: {
		find: {
			summary: 'List room owners',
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
			summary: 'Get a room owner entry',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Those of their tenant\'s rooms.',
				roomOwner: 'Those of their tenant\'s rooms.',
				user: 'Those of their tenant\'s rooms.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of a room of another tenant.' } ]
		},
		create: {
			summary: 'Make a user an owner of a room',
			access: {
				superAdmin: 'Any room.',
				tenantAdmin: 'Their tenant\'s rooms.',
				roomOwner: 'The rooms they own.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{ status: 403, when: 'The caller neither owns the room nor is an admin of its tenant ("You are not an owner of this room"), or the user is of another tenant ("userId must belong to your tenant").' }
			]
		},
		remove: {
			summary: 'Take a room from an owner',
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
