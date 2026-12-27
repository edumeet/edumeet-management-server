import type { Knex } from 'knex';

import type { Application } from '../../declarations';
import { logger } from '../../logger';

const CLEANUP_INTERVAL_MS = 6 * 60 * 60_000;

let timer: ReturnType<typeof setInterval> | undefined;

export const removeExpiredAttendanceLists = async (db: Knex, now = Date.now()): Promise<number> =>
	db('attendanceLists').where('expiresAt', '<=', now)
		.delete();

const cleanUp = (app: Application): void => {
	removeExpiredAttendanceLists(app.get('postgresqlClient'))
		.then((removed) => {
			if (removed) logger.info(`[attendanceLists/cleanup] removed ${removed} expired attendance lists`);
		})
		.catch((err) => logger.error('[attendanceLists/cleanup] failed:', err));
};

export const stopAttendanceCleanup = (): void => {
	clearInterval(timer);
	timer = undefined;
};

export const startAttendanceCleanup = (app: Application): void => {
	stopAttendanceCleanup();
	cleanUp(app);
	timer = setInterval(() => cleanUp(app), CLEANUP_INTERVAL_MS);
	timer.unref();
};
