// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in meetingAttendees.ts and hooks/isRoomOwnerOrAdminForMeeting.ts; test/apidocs.test.ts
// fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	meetingAttendeeSchema,
	meetingAttendeeQuerySchema,
	meetingAttendeeDataSchema,
	meetingAttendeePatchSchema,
	meetingAttendeeExternalResolver
} from './meetingAttendees.schema';
import { meetingAttendeePath, meetingAttendeeMethods } from './meetingAttendees.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notOwner = { status: 403, when: 'The meeting\'s room is not one the caller owns, and the caller is not an admin of its tenant ("You are not an owner of this room").' };
const managers = {
	superAdmin: 'Only for meetings in rooms they own, as a room owner.',
	tenantAdmin: 'For meetings in any room of their tenant.',
	roomOwner: 'For meetings in the rooms they own.',
	user: 'None, also not for meetings they are invited to.'
};

export const meetingAttendeeDocs: ServiceDoc = {
	path: meetingAttendeePath,
	methods: meetingAttendeeMethods,
	title: 'Meeting attendees',
	description: [
		'Who is invited to a meeting: one entry per meeting and e-mail address. An attendee can be a user of the',
		'tenant (`userId`) or anyone with an address.',
		'',
		'Only the owners of the meeting\'s room and the admins of its tenant manage attendees. Every request names',
		'the meeting, or an attendee by id.',
		'',
		'**Mail.** When the tenant has invitations switched on (`tenantInviteConfigs`), adding an attendee sends',
		'them the invitation and the other attendees an update; removing one sends them a cancellation and the',
		'others an update. Changing an attendee sends nothing.'
	].join('\n'),
	schemas: {
		result: meetingAttendeeSchema,
		query: meetingAttendeeQuerySchema,
		create: meetingAttendeeDataSchema,
		patch: meetingAttendeePatchSchema
	},
	externalResolver: meetingAttendeeExternalResolver,
	methodDocs: {
		find: {
			summary: 'List the attendees of meetings',
			description: '`meetingId` is required: one id, or several with `$in` (at most 5000). Every meeting named must be one the caller manages.',
			access: managers,
			errors: [
				{ status: 400, when: 'The query has no `meetingId` ("meetingId required"), or more than 5000.' },
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'A meeting named does not exist or belongs to another tenant ("No record found").' }
			]
		},
		get: {
			summary: 'Get an attendee',
			access: managers,
			errors: [
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'No such attendee, or one of another tenant\'s meeting.' }
			]
		},
		create: {
			summary: 'Invite someone to a meeting',
			description: [
				'One attendee per request. `partstat` starts as `NEEDS-ACTION` and cannot be sent. For everyone but super',
				'admins, a `userId` must be a user of the caller\'s tenant. A meeting has at most',
				'`invites.maxAttendeesPerMeeting` attendees (server configuration, 300 by default).'
			].join('\n'),
			access: managers,
			errors: [
				{ status: 400, when: 'The body does not match the schema or has no `meetingId`, the address is already an attendee of the meeting, or the meeting is full ("A meeting can have at most … attendees").' },
				notAuthenticated,
				{ status: 403, when: 'The meeting\'s room is not one the caller owns, and the caller is not an admin of its tenant ("You are not an owner of this room"), or `userId` is a user of another tenant ("userId must belong to your tenant").' },
				{ status: 404, when: 'No such meeting, or one of another tenant ("No record found").' },
				{ status: 405, when: 'The body is an array ("Can not create multiple entries").' }
			]
		},
		patch: {
			summary: 'Change an attendee',
			description: 'Changes the fields that are sent; the meeting cannot be changed. Sends no mail.',
			access: managers,
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				{ status: 403, when: 'The meeting\'s room is not one the caller owns, and the caller is not an admin of its tenant ("You are not an owner of this room"), or `userId` is a user of another tenant ("userId must belong to your tenant").' },
				{ status: 404, when: 'No such attendee, or one of another tenant\'s meeting.' }
			]
		},
		remove: {
			summary: 'Take an attendee off a meeting',
			description: 'Answers for single occurrences (`meetingOccurrenceRsvps`) go with the attendee.',
			access: managers,
			errors: [
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'No such attendee, or one of another tenant\'s meeting.' }
			]
		}
	}
};
