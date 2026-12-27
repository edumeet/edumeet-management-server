import type { ServiceDoc } from '../../apidocs/types';
import { attendanceReportPath, attendanceReportMethods, attendanceReportDataSchema, attendanceReportResultSchema } from './attendanceReports';

const none = 'None.';

export const attendanceReportDocs: ServiceDoc = {
	path: attendanceReportPath,
	methods: attendanceReportMethods,
	title: 'Attendance reports',
	description: [
		'For the room servers: they report who joins and leaves a meeting, for the room\'s attendance lists',
		'(`attendanceLists`). Not for other clients.'
	].join('\n'),
	schemas: { create: attendanceReportDataSchema },
	methodDocs: {
		create: {
			summary: 'Report who joined and left a meeting',
			description: [
				'The first report of a meeting opens its list, when the room has `attendanceEnabled` and the tenant has',
				'`attendanceDays`. The list then takes all reports of that meeting, also when one of the two is switched off',
				'meanwhile: people were told about the list when they joined. The list is deleted `attendanceDays` after the',
				'start of the meeting; a later change of that number is for new lists only.',
				'',
				'Sending the same report again changes nothing. A stay keeps the account it was reported with, also when that',
				'account is deleted. A meeting without reports for 15 minutes counts as over.'
			].join('\n'),
			access: {
				superAdmin: 'Allowed (the room servers\' account counts as super admin).',
				tenantAdmin: none,
				roomOwner: none,
				user: none
			},
			response: { status: 201, description: 'Whether the report was stored.', schema: attendanceReportResultSchema },
			errors: [
				{ status: 400, when: 'The body does not match the schema, an id is not a positive integer, or the `sessionId` belongs to another room.' },
				{ status: 401, when: 'No valid access token.' },
				{ status: 403, when: 'The caller is not a super admin ("You do not have the correct permissions.").' }
			]
		}
	}
};
