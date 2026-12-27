import type { ServiceDoc } from '../../apidocs/types';
import { attendanceListPath, attendanceListMethods } from './attendanceLists';
import { attendanceListQuerySchema, attendanceListSchema } from './attendanceLists.schema';

const access = {
	superAdmin: 'All rooms.',
	tenantAdmin: 'The rooms of their tenant.',
	roomOwner: 'The rooms they own.',
	user: 'None.'
};
const notAuthenticated = { status: 401, when: 'No valid access token.' };

export const attendanceListDocs: ServiceDoc = {
	path: attendanceListPath,
	methods: attendanceListMethods,
	title: 'Attendance lists',
	description: [
		'Who was in a meeting, and when. A room has one list per meeting: from the first person who joins until the last',
		'one leaves. Lists are kept only when the tenant allows it (`attendanceDays` in `defaults`) and the room has',
		'`attendanceEnabled`, and are deleted at `expiresAt`. Rooms without a room entry (ad-hoc rooms) have none.',
		'',
		'The owners of the room, the admins of its tenant and super admins can read its lists. Nobody can change or delete',
		'one. An entry stays in its list when the account of the person is deleted.'
	].join('\n'),
	schemas: { result: attendanceListSchema, query: attendanceListQuerySchema },
	methodDocs: {
		find: {
			summary: 'List a room\'s attendance lists',
			description: 'The newest first, without the people. The query must name the room.',
			access,
			errors: [
				{ status: 400, when: 'The query has no valid `roomId`.' },
				notAuthenticated,
				{ status: 403, when: 'The caller is neither an owner of the room nor an admin ("You are not an owner of this room").' }
			]
		},
		get: {
			summary: 'Get an attendance list with its people',
			access,
			errors: [ notAuthenticated, { status: 404, when: 'No such list, it is past `expiresAt`, or the caller may not read the lists of its room.' } ]
		}
	}
};
