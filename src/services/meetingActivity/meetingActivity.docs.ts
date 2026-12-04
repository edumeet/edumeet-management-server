// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in meetingActivity.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { meetingActivityPath, meetingActivityMethods, meetingActivityDataSchema, meetingActivityResultSchema } from './meetingActivity';

const none = 'None.';

export const meetingActivityDocs: ServiceDoc = {
	path: meetingActivityPath,
	methods: meetingActivityMethods,
	title: 'Meeting activity',
	description: [
		'For the room servers: they report that a meeting\'s room is in use. The server notes the time with the',
		'meeting (it is not part of the meeting\'s data). Not for other clients.'
	].join('\n'),
	schemas: { create: meetingActivityDataSchema },
	methodDocs: {
		create: {
			summary: 'Report that a meeting\'s room is in use',
			description: 'Marks the meeting of the room that has this `meetingToken`. A token of another room marks nothing.',
			access: {
				superAdmin: 'Allowed (the room servers\' account counts as super admin).',
				tenantAdmin: none,
				roomOwner: none,
				user: none
			},
			response: { status: 201, description: 'How many meetings were marked.', schema: meetingActivityResultSchema },
			errors: [
				{ status: 400, when: 'The body has no valid `roomId` ("roomId required") or no `meetingToken` ("meetingToken required").' },
				{ status: 401, when: 'No valid access token.' },
				{ status: 403, when: 'The caller is not a super admin ("You do not have the correct permissions.").' }
			]
		}
	}
};
