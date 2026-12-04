import { NotFound } from '@feathersjs/errors';
import { authenticate } from '@feathersjs/authentication';
import { hooks as schemaHooks } from '@feathersjs/schema';
import type { Knex } from 'knex';

import {
	meetingDataValidator,
	meetingPatchValidator,
	meetingQueryValidator,
	meetingResolver,
	meetingExternalResolver,
	meetingDataResolver,
	meetingPatchResolver,
	meetingQueryResolver
} from './meetings.schema';

import type { Application, HookContext } from '../../declarations';
import { MeetingService, getOptions } from './meetings.class';
import { meetingPath, meetingMethods } from './meetings.shared';
import { isRoomOwnerOrAdminForMeeting } from '../../hooks/isRoomOwnerOrAdminForMeeting';
import { limitMeetingsPerRoom } from '../../hooks/limitMeetingsPerRoom';
import { transaction } from '@feathersjs/knex';
import { beforeMeetingRemoveDispatch } from '../../invites/dispatcher';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';
import { logger } from '../../logger';

export * from './meetings.class';
export * from './meetings.schema';

const computeVisibleMeetingIds = async (context: HookContext, userId: number): Promise<number[]> => {
	const knex = context.app.get('postgresqlClient');

	const [ attendeeRows, ownerRows ] = await Promise.all([
		knex('meetingAttendees')
			.select('meetingId')
			.where({ userId }),
		knex('roomOwners')
			.select('roomId')
			.where({ userId })
	]);
	const attendeeMeetingIds = attendeeRows.map((r: { meetingId: number }) => r.meetingId);
	const ownedRoomIds = ownerRows.map((r: { roomId: number }) => r.roomId);

	const rows = await knex('meetings')
		.select('id')
		.where((qb: Knex.QueryBuilder) => {
			qb.where('organizerId', userId);
			if (attendeeMeetingIds.length > 0) qb.orWhereIn('id', attendeeMeetingIds);
			if (ownedRoomIds.length > 0) qb.orWhereIn('roomId', ownedRoomIds);
		});

	// Numbers: PostgreSQL returns bigint ids as strings, and the checks below compare with the
	// ids of the request as numbers.
	return rows.map((r: { id: number | string }) => Number(r.id));
};

// restricts find to meetings a non-admin user is involved in: organizer, attendee, or room owner
export const scopeFindVisibility = async (context: HookContext): Promise<void> => {
	if (!notSuperAdmin()(context)) return;
	const user = context.params.user;

	if (!user) return;
	if (user.tenantAdmin || user.tenantOwner) return;

	const visibleIds = await computeVisibleMeetingIds(context, user.id);
	const query = context.params.query ?? {};

	if (visibleIds.length === 0) {
		query.id = -1;
	} else if (query.id !== undefined) {
		const existing = query.id;

		if (typeof existing === 'number' || typeof existing === 'string') {
			const n = Number(existing);

			query.id = visibleIds.includes(n) ? n : -1;
		} else if (existing && typeof existing === 'object' && Array.isArray(existing.$in)) {
			// a set: the list is as long as the request made it
			const visible = new Set(visibleIds);
			const intersect = (existing.$in as unknown[]).map(Number).filter((i) => visible.has(i));

			query.id = intersect.length > 0 ? { $in: intersect } : -1;
		} else {
			query.id = { $in: visibleIds };
		}
	} else {
		query.id = { $in: visibleIds };
	}
	context.params.query = query;
};

// after.create: auto-add the organizer as an ACCEPTED attendee so the meeting appears
// in their own attendee list (and in the ICS guest list that goes out to others).
// Idempotent — skips if the organizer is already in the attendee list.
// Organizer is never emailed their own invite (dispatcher filters by organizerId).
const addOrganizerAsAttendee = async (context: HookContext): Promise<void> => {
	if (!context.result) return;
	const meeting = context.result as { id?: number | string, organizerId?: number | string };

	if (!meeting.id || !meeting.organizerId) return;
	try {
		const organizer = await context.app.service('users').get(Number(meeting.organizerId)) as { email?: string, name?: string };
		const email = organizer.email?.toLowerCase();

		if (!email) return;

		const existing = await context.app.service('meetingAttendees').find({
			paginate: false,
			query: { meetingId: Number(meeting.id), email }
		});
		const list = Array.isArray(existing) ? existing : (existing as { data: unknown[] }).data;

		if ((list as unknown[]).length > 0) return;

		const created = await context.app.service('meetingAttendees').create({
			meetingId: Number(meeting.id),
			userId: Number(meeting.organizerId),
			email,
			// A user may have no name (null), which the attendee's optional name does not take.
			...(organizer.name ? { name: organizer.name } : {})
		}, { provider: undefined }) as { id: number | string };

		await context.app.service('meetingAttendees').patch(
			Number(created.id),
			{ partstat: 'ACCEPTED' },
			{ provider: undefined }
		);
	} catch (err) {
		logger.warn('[meetings] failed to auto-add organizer as attendee:', err);
	}
};

// restricts get — validates context.id is in the visible set for non-admins
export const scopeGetVisibility = async (context: HookContext): Promise<void> => {
	if (!notSuperAdmin()(context)) return;
	const user = context.params.user;

	if (!user) return;
	if (user.tenantAdmin || user.tenantOwner) return;
	if (context.id === undefined || context.id === null) return;

	const visibleIds = await computeVisibleMeetingIds(context, user.id);

	if (!visibleIds.includes(Number(context.id)))
		throw new NotFound('Meeting not found');
};

// rewrites query.upcomingForMe into an id $in filter of meetings the user organizes or attends
const applyUpcomingForMe = async (context: HookContext): Promise<void> => {
	const query = context.params.query ?? {};

	if (!query.upcomingForMe) return;
	const userId = context.params.user?.id;

	if (!userId) {
		delete query.upcomingForMe;

		return;
	}

	const knex = context.app.get('postgresqlClient');
	const now = Date.now();

	const attendeeRows = await knex('meetingAttendees')
		.select('meetingId')
		.where({ userId });
	const attendeeMeetingIds = attendeeRows.map((r: { meetingId: number }) => r.meetingId);

	const rows = await knex('meetings')
		.select('id')
		.where((qb: Knex.QueryBuilder) => {
			qb.where('organizerId', userId);
			if (attendeeMeetingIds.length > 0) qb.orWhereIn('id', attendeeMeetingIds);
		})
		.andWhere((qb: Knex.QueryBuilder) => {
			qb.where('endsAt', '>', now);
			qb.orWhere('recurrenceEnd', '>', now);
			qb.orWhereNull('recurrenceEnd');
		})
		.andWhereNot('status', 'CANCELLED');

	const ids = rows.map((r: { id: number }) => r.id);

	delete query.upcomingForMe;
	query.id = ids.length > 0 ? { $in: ids } : -1;
	context.params.query = query;
};

export const meeting = (app: Application) => {
	app.use(meetingPath, new MeetingService(getOptions(app)), {
		methods: meetingMethods,
		events: []
	});

	app.service(meetingPath).hooks({
		around: {
			all: [
				authenticate('jwt'),
				schemaHooks.resolveExternal(meetingExternalResolver),
				schemaHooks.resolveResult(meetingResolver)
			]
		},
		before: {
			all: [
				schemaHooks.validateQuery(meetingQueryValidator),
				schemaHooks.resolveQuery(meetingQueryResolver)
			],
			find: [ applyUpcomingForMe, scopeFindVisibility ],
			get: [ scopeGetVisibility ],
			create: [
				isRoomOwnerOrAdminForMeeting,
				schemaHooks.validateData(meetingDataValidator),
				schemaHooks.resolveData(meetingDataResolver),
				// Last: inside the transaction only its own connection is used. A hook that took a
				// second one would wait for the pool while holding the lock the others wait for.
				transaction.start(),
				limitMeetingsPerRoom
			],
			patch: [
				isRoomOwnerOrAdminForMeeting,
				schemaHooks.validateData(meetingPatchValidator),
				async (context) => {
					// bump sequence on every patch so attendees get iTIP REQUEST/CANCEL updates
					const current = await context.app.service('meetings').get(context.id as number);
					const data = context.data as Record<string, unknown>;

					data.sequence = (current.sequence ?? 0) + 1;
				},
				schemaHooks.resolveData(meetingPatchResolver),
				transaction.start(),
				limitMeetingsPerRoom
			],
			remove: [ isRoomOwnerOrAdminForMeeting, beforeMeetingRemoveDispatch ]
		},
		after: {
			all: [],
			// The organizer is added through other services, after the meeting is committed.
			create: [ transaction.end(), addOrganizerAsAttendee ],
			patch: [ transaction.end() ]
		},
		error: {
			all: [],
			create: [ transaction.rollback() ],
			patch: [ transaction.rollback() ]
		}
	});
};

declare module '../../declarations' {
	interface ServiceTypes {
		[meetingPath]: MeetingService
	}
}
