import { authenticate } from '@feathersjs/authentication';
import { hooks as schemaHooks } from '@feathersjs/schema';

import type { Application } from '../../declarations';
import { AttendanceListService } from './attendanceLists.class';
import { attendanceListQueryValidator } from './attendanceLists.schema';

export const attendanceListPath = 'attendanceLists';
export const attendanceListMethods = [ 'find', 'get' ] as const;

declare module '../../declarations' {
	interface ServiceTypes {
		[attendanceListPath]: AttendanceListService
	}
}

export const attendanceList = (app: Application) => {
	app.use(attendanceListPath, new AttendanceListService(app), { methods: [ ...attendanceListMethods ], events: [] });

	app.service(attendanceListPath).hooks({
		around: {
			all: [ authenticate('jwt') ]
		},
		before: {
			find: [ schemaHooks.validateQuery(attendanceListQueryValidator) ]
		}
	});
};
