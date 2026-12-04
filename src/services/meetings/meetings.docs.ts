// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in meetings.ts and hooks/isRoomOwnerOrAdminForMeeting.ts; test/apidocs.test.ts
// fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	meetingSchema,
	meetingQuerySchema,
	meetingDataSchema,
	meetingPatchSchema,
	meetingExternalResolver
} from './meetings.schema';
import { meetingPath, meetingMethods } from './meetings.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notOwner = { status: 403, when: 'The meeting\'s room is not one the caller owns, and the caller is not an admin of its tenant ("You are not an owner of this room").' };
const managers = {
	superAdmin: 'Only in rooms they own, as a room owner.',
	tenantAdmin: 'In any room of their tenant.',
	roomOwner: 'In the rooms they own.',
	user: 'None, also not for meetings they organized or are invited to.'
};
const readers = {
	superAdmin: 'The meetings of their tenant; a super admin without a tenant, such as the room servers\' account, those of all tenants.',
	tenantAdmin: 'Every meeting of their tenant.',
	roomOwner: 'The meetings in the rooms they own, and those they organized or are an attendee of.',
	user: 'The meetings they organized or are an attendee of (as a user, `userId`).'
};

export const meetingDocs: ServiceDoc = {
	path: meetingPath,
	methods: meetingMethods,
	title: 'Meetings',
	description: [
		'Scheduled meetings in a room, single or recurring (`rrule`). The owners of the room and the admins of its',
		'tenant plan them; the attendees are in `meetingAttendees`, and answers for single occurrences of a recurring',
		'meeting in `meetingOccurrenceRsvps`.',
		'',
		'Everyone who sees a meeting sees its attendees (`attendees`), with their addresses and answers, as an invitation',
		'lists its guests. Changing the attendees goes through `meetingAttendees`.',
		'',
		'**Mail.** When the tenant has invitations switched on (`tenantInviteConfigs`), creating a meeting sends the',
		'invitations, every change sends the attendees an update (a cancellation when `status` becomes `CANCELLED`),',
		'and removing it sends them a cancellation. The organizer is an attendee as well and gets the same mail.',
		'',
		'Users without a tenant who are not super admins see no meetings.'
	].join('\n'),
	schemas: {
		result: meetingSchema,
		query: meetingQuerySchema,
		create: meetingDataSchema,
		patch: meetingPatchSchema
	},
	externalResolver: meetingExternalResolver,
	// The resolver sends rrule only for a rule it can expand; lastActiveAt never.
	resolverSample: { rrule: 'FREQ=WEEKLY;COUNT=10', startsAt: Date.UTC(2030, 0, 7, 9), endsAt: Date.UTC(2030, 0, 7, 10) },
	methodDocs: {
		find: {
			summary: 'List meetings',
			description: [
				'The list holds only meetings the caller may see (see the table), whatever the query asks for; for a user of a',
				'tenant, `tenantId` is always their own.',
				'',
				'`upcomingForMe=true` lists the meetings the caller organized or is an attendee of (as a user), that are not',
				'`CANCELLED` and not over: a single meeting until its `endsAt`, a recurring one while its `recurrenceEnd` is',
				'later than now or not set. This is what the client\'s list of upcoming meetings asks for.'
			].join('\n'),
			access: readers,
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a meeting',
			access: readers,
			errors: [
				notAuthenticated,
				{ status: 404, when: 'No such meeting, one of another tenant, or one the caller may not see ("Meeting not found"; for super admins and the tenant\'s admins and owners "No record found for id …").' }
			]
		},
		create: {
			summary: 'Plan a meeting',
			description: [
				'`roomId` is required. The tenant and the organizer are taken from the caller, who is added as an attendee',
				'who has accepted. A room has at most `invites.maxMeetingsPerRoom` meetings that are recurring or have not',
				'ended (server configuration, 100 by default).'
			].join('\n'),
			access: managers,
			errors: [
				{ status: 400, when: 'The body does not match the schema, has no `roomId` ("No room id provided"), or the room already has as many meetings as allowed ("A room can have at most … recurring or upcoming meetings …").' },
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'For the tenant\'s admins and owners: no such room ("No record found"). Everyone else gets the 403 then.' }
			]
		},
		patch: {
			summary: 'Change a meeting',
			description: [
				'Changes the fields that are sent, and adds one to `sequence`. Moving the meeting to another room (`roomId`)',
				'needs the right for both rooms, and counts against the new room\'s limit of meetings.'
			].join('\n'),
			access: managers,
			errors: [
				{ status: 400, when: 'The body does not match the schema, or the new room already has as many meetings as allowed.' },
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'No such meeting, or one of another tenant ("No record found").' }
			]
		},
		remove: {
			summary: 'Remove a meeting',
			description: 'Its attendees and their answers go with it.',
			access: managers,
			errors: [
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'No such meeting, or one of another tenant ("No record found").' }
			]
		}
	}
};
