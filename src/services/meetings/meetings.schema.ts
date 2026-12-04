import { randomUUID } from 'crypto';
import { resolve, virtual } from '@feathersjs/schema';
import { Type, getValidator, querySyntax, StringEnum } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';
import { generateMeetingToken } from './meetingToken';
import { MEETING_TIME_MAX, MEETING_TIME_MIN, RRULE_MAX_LENGTH, RRULE_PATTERN, isExpandableMeeting } from '../../invites/rrulePolicy';
import { meetingTokenWindow } from '../../invites/meetingWindow';
import { isSuperAdmin } from '../../hooks/accessDecision';

export { RRULE_PATTERN };

export const MeetingStatus = StringEnum([ 'CONFIRMED', 'CANCELLED' ]);

export const meetingSchema = Type.Object(
	{
		id: Type.Integer(),
		roomId: Type.Integer(),
		tenantId: Type.Integer(),
		organizerId: Type.Integer(),
		title: Type.String(),
		description: Type.Optional(Type.String()),
		startsAt: Type.Number({ minimum: MEETING_TIME_MIN, maximum: MEETING_TIME_MAX }),
		endsAt: Type.Number({ minimum: MEETING_TIME_MIN, maximum: MEETING_TIME_MAX }),
		timezone: Type.String(),
		locale: Type.String(),
		uid: Type.String(),
		meetingToken: Type.String(),
		sequence: Type.Number(),
		status: MeetingStatus,
		rrule: Type.Optional(Type.String({ maxLength: RRULE_MAX_LENGTH, pattern: RRULE_PATTERN })),
		recurrenceEnd: Type.Optional(Type.Number()),
		recurrenceCount: Type.Optional(Type.Number()),
		lastActiveAt: Type.Optional(Type.Union([ Type.Number(), Type.Null() ])),
		createdAt: Type.Number(),
		updatedAt: Type.Number(),

		// virtuals
		room: Type.Optional(Type.Any()),
		attendees: Type.Optional(Type.Array(Type.Any())),
		tokenWindow: Type.Optional(Type.Any()),
	},
	{ $id: 'Meeting', additionalProperties: false }
);
export type Meeting = Static<typeof meetingSchema>

// The rooms whose full data the caller may see in a meeting, once per request: every room for
// internal calls, super admins and the tenant's admins and owners, else the rooms they own.
const managedRooms = new WeakMap<object, Promise<'all' | Set<string>>>();
const roomsManagedBy = (context: HookContext): Promise<'all' | Set<string>> => {
	const { params } = context;
	let rooms = managedRooms.get(params);

	if (!rooms) {
		rooms = (async () => {
			const user = params.user;

			if (!params.provider) return 'all' as const;
			if (!user) return new Set<string>();
			if (isSuperAdmin(user.roles) || user.tenantAdmin || user.tenantOwner) return 'all' as const;

			const owned: Array<{ roomId: unknown }> = await context.app.get('postgresqlClient')('roomOwners')
				.select('roomId')
				.where({ userId: user.id });

			return new Set(owned.map(({ roomId }) => String(roomId)));
		})();
		managedRooms.set(params, rooms);
	}

	return rooms;
};

export const meetingResolver = resolve<Meeting, HookContext>({
	// The full room (with its owners and roles) for those who manage it; an attendee gets what
	// the client uses of it, as rooms and roomUserRoles give them nothing: the name for the join
	// link, and meetingsOnly, which decides whether the link carries the meeting token.
	room: virtual(async (meeting, context) => {
		if (!meeting.roomId) return undefined;

		try {
			const room = await context.app.service('rooms').get(meeting.roomId);
			const managed = await roomsManagedBy(context);

			return managed === 'all' || managed.has(String(meeting.roomId))
				? room
				: { id: room.id, name: room.name, meetingsOnly: room.meetingsOnly };
		} catch {
			return undefined;
		}
	}),
	attendees: virtual(async (meeting, context) => {
		const result = await context.app.service('meetingAttendees').find({
			paginate: false,
			query: { meetingId: meeting.id }
		});

		return result as unknown[];
	}),
	// Only for a lookup by token: the room server asks whether the meeting is open now.
	// Only for a lookup by one token: a query operator on meetingToken would expand every
	// visible series on the page.
	tokenWindow: virtual(async (meeting, context) => (typeof context.params?.query?.meetingToken === 'string'
		? meetingTokenWindow(meeting, Date.now())
		: undefined)),
});

export const meetingExternalResolver = resolve<Meeting, HookContext>({
	// The clients expand the rule themselves; one stored before the limits (rrulePolicy) could
	// hang their browser, so it is not handed out and the meeting shows as a single one.
	rrule: async (value, meeting) => (isExpandableMeeting(meeting) ? value : undefined),
	// When the room was last in use is bookkeeping for the token window, not meeting data.
	lastActiveAt: async () => undefined
});

// A bare UUID with no "@domain" part. RFC 5545 leaves the UID form open and RFC 7986
// recommends exactly this. A domain suffix is actively harmful in practice: Thunderbird
// names the CalDAV resource after the UID with every character outside [A-Za-z0-9_.-]
// replaced by "_", so an "@" makes the filename differ from the UID inside the file, and
// Google's CalDAV then refuses to create the attendee copy (HTTP 400). Outlook UIDs carry no
// "@" and are accepted into the same calendar; ours, with either the old ".local" suffix or
// a tenant FQDN, were not. Existing meetings keep the UID they were sent with.
const buildMeetingUid = (): string => randomUUID();

export const meetingDataSchema = Type.Omit(
	meetingSchema,
	[ 'id', 'tenantId', 'organizerId', 'uid', 'meetingToken', 'sequence', 'status', 'lastActiveAt', 'createdAt', 'updatedAt', 'room', 'attendees', 'tokenWindow' ],
	{ $id: 'MeetingData', additionalProperties: false }
);
export type MeetingData = Static<typeof meetingDataSchema>
export const meetingDataValidator = getValidator(meetingDataSchema, dataValidator);
export const meetingDataResolver = resolve<Meeting, HookContext>({
	tenantId: async (_value, _data, context) => {
		if (context.params.user?.tenantId != null)
			return parseInt(String(context.params.user.tenantId));

		return undefined;
	},
	organizerId: async (_value, _data, context) => context.params.user?.id,
	uid: async () => buildMeetingUid(),
	meetingToken: async () => generateMeetingToken(),
	sequence: async () => 0,
	status: async () => 'CONFIRMED' as const,
	locale: async (value) => value ?? 'en',
	createdAt: async () => Date.now(),
	updatedAt: async () => Date.now()
});

export const meetingPatchSchema = Type.Partial(
	Type.Omit(meetingSchema, [
		'id', 'tenantId', 'organizerId', 'uid', 'meetingToken', 'lastActiveAt', 'createdAt', 'room', 'attendees', 'tokenWindow'
	]),
	{ $id: 'MeetingPatch' }
);
export type MeetingPatch = Static<typeof meetingPatchSchema>
export const meetingPatchValidator = getValidator(meetingPatchSchema, dataValidator);
export const meetingPatchResolver = resolve<Meeting, HookContext>({
	updatedAt: async () => Date.now()
});

export const meetingQueryProperties = Type.Pick(meetingSchema, [ 'id', 'tenantId', 'roomId', 'organizerId', 'status', 'uid', 'meetingToken' ]);
export const meetingQuerySchema = Type.Intersect(
	[
		querySyntax(meetingQueryProperties),
		Type.Object({
			upcomingForMe: Type.Optional(Type.Boolean())
		}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type MeetingQuery = Static<typeof meetingQuerySchema>
export const meetingQueryValidator = getValidator(meetingQuerySchema, queryValidator);
export const meetingQueryResolver = resolve<MeetingQuery, HookContext>({
	tenantId: async (value, _query, context) => {
		if (context.params.user?.tenantId != null)
			return parseInt(String(context.params.user.tenantId));

		return value;
	}
});
