// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in meetingOccurrenceRsvps.ts and hooks/isRoomOwnerOrAdminForMeeting.ts;
// test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	meetingOccurrenceRsvpSchema,
	meetingOccurrenceRsvpQuerySchema,
	meetingOccurrenceRsvpDataSchema,
	meetingOccurrenceRsvpPatchSchema,
	meetingOccurrenceRsvpExternalResolver
} from './meetingOccurrenceRsvps.schema';
import { meetingOccurrenceRsvpPath, meetingOccurrenceRsvpMethods } from './meetingOccurrenceRsvps.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notOwner = { status: 403, when: 'The meeting\'s room is not one the caller owns, and the caller is not an admin of its tenant ("You are not an owner of this room").' };
const notFound = { status: 404, when: 'No such answer, or one of another tenant\'s meeting.' };
const managers = {
	superAdmin: 'Only for meetings in rooms they own, as a room owner.',
	tenantAdmin: 'For meetings in any room of their tenant.',
	roomOwner: 'For meetings in the rooms they own.',
	user: 'None, also not for their own answers.'
};

export const meetingOccurrenceRsvpDocs: ServiceDoc = {
	path: meetingOccurrenceRsvpPath,
	methods: meetingOccurrenceRsvpMethods,
	title: 'Answers for single occurrences',
	description: [
		'An attendee\'s answer for one occurrence of a recurring meeting, when it differs from their answer for the',
		'series (`partstat` of the attendee). One entry per attendee and occurrence. The server writes them when it',
		'reads such a reply from the tenant\'s mailbox.',
		'',
		'The same callers as for `meetingAttendees` read and change them. Every request names the attendee, or an',
		'answer by id. Nothing here sends mail.'
	].join('\n'),
	schemas: {
		result: meetingOccurrenceRsvpSchema,
		query: meetingOccurrenceRsvpQuerySchema,
		create: meetingOccurrenceRsvpDataSchema,
		patch: meetingOccurrenceRsvpPatchSchema
	},
	externalResolver: meetingOccurrenceRsvpExternalResolver,
	methodDocs: {
		find: {
			summary: 'List the answers of attendees',
			description: '`meetingAttendeeId` is required: one id, or several with `$in` (at most 5000), so that the answers of all attendees of a meeting come in one request.',
			access: managers,
			errors: [
				{ status: 400, when: 'The query has no `meetingAttendeeId` ("meetingAttendeeId required"), or more than 5000.' },
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'An attendee named does not exist or belongs to another tenant\'s meeting ("No record found").' }
			]
		},
		get: {
			summary: 'Get an answer',
			access: managers,
			errors: [ notAuthenticated, notOwner, notFound ]
		},
		create: {
			summary: 'Record an answer for one occurrence',
			access: managers,
			errors: [
				{ status: 400, when: 'The body does not match the schema, or the attendee already has an answer for that occurrence.' },
				notAuthenticated,
				notOwner,
				{ status: 404, when: 'No such attendee, or one of another tenant\'s meeting ("No record found").' }
			]
		},
		patch: {
			summary: 'Change an answer',
			description: 'Changes `partstat` and the reply fields; the attendee and the occurrence cannot be changed.',
			access: managers,
			errors: [
				{ status: 400, when: 'The body does not match the schema.' },
				notAuthenticated,
				notOwner,
				notFound
			]
		},
		remove: {
			summary: 'Remove an answer',
			description: 'The attendee\'s answer for the series applies to the occurrence again.',
			access: managers,
			errors: [ notAuthenticated, notOwner, notFound ]
		}
	}
};
