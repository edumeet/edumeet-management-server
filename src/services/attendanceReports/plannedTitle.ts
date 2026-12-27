import type { Knex } from 'knex';

import { meetingTokenWindow } from '../../invites/meetingWindow';
import { isExpandableMeeting } from '../../invites/rrulePolicy';

const EARLY_MS = 30 * 60_000;

interface PlannedMeeting {
	title: string | null;
	startsAt: number | string;
	endsAt: number | string;
	timezone: string | null;
	rrule: string | null;
}

export const plannedTitle = async (db: Knex, roomId: number, startedAt: number, meetingToken?: string): Promise<string | null> => {
	if (meetingToken) {
		const meeting = await db('meetings').where({ roomId, meetingToken })
			.first('title');

		return meeting?.title ?? null;
	}

	const meetings: PlannedMeeting[] = await db('meetings')
		.where({ roomId, status: 'CONFIRMED' })
		.where('startsAt', '<=', startedAt + EARLY_MS)
		.where((query) => query.where('endsAt', '>', startedAt).orWhereNotNull('rrule'))
		.select('title', 'startsAt', 'endsAt', 'timezone', 'rrule');

	const [ closest ] = meetings
		.filter((meeting) => !meeting.rrule || isExpandableMeeting(meeting))
		.map((meeting) => ({ title: meeting.title, ...meetingTokenWindow(meeting, startedAt) }))
		.filter(({ state, startsAt, endsAt }) => state === 'open' && startsAt - startedAt <= EARLY_MS && endsAt > startedAt)
		.sort((a, b) => Math.abs(a.startsAt - startedAt) - Math.abs(b.startsAt - startedAt));

	return closest?.title ?? null;
};
