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

// The title column is a VARCHAR(255). Every invitation and cancellation carries the description
// in its ICS, text and HTML bodies.
export const MEETING_TITLE_MAX_LENGTH = 255;
export const MEETING_DESCRIPTION_MAX_LENGTH = 10000;

export const meetingSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the meeting, assigned by the server.' }),
		roomId: Type.Integer({ description: 'The room the meeting takes place in. A patch can move the meeting to another room the caller manages.' }),
		tenantId: Type.Integer({ description: 'The tenant, taken from the user who creates the meeting.' }),
		organizerId: Type.Integer({ description: 'The user who created the meeting. Set by the server.' }),
		title: Type.String({ maxLength: MEETING_TITLE_MAX_LENGTH, description: 'Title, shown in the invitation and in the list of upcoming meetings.' }),
		description: Type.Optional(Type.String({ maxLength: MEETING_DESCRIPTION_MAX_LENGTH, description: 'Text of the invitation.' })),
		startsAt: Type.Number({ minimum: MEETING_TIME_MIN, maximum: MEETING_TIME_MAX, description: 'Start, in milliseconds since 1970-01-01 UTC, between the years 2000 and 2100. For a recurring meeting, the start of the first occurrence.' }),
		endsAt: Type.Number({ minimum: MEETING_TIME_MIN, maximum: MEETING_TIME_MAX, description: 'End, in milliseconds since 1970-01-01 UTC; with `startsAt` it gives the length of every occurrence. The server does not check that it is after `startsAt`.' }),
		timezone: Type.String({ description: 'The time zone the meeting is planned in (IANA name, for example `Europe/Oslo`). Occurrences of a recurring meeting follow it.' }),
		locale: Type.String({ description: 'Language of the invitation mail, for example `en`. Default `en`.' }),
		uid: Type.String({ description: 'The calendar UID of the meeting (iCalendar `UID`). Set by the server.' }),
		meetingToken: Type.String({ description: 'Set by the server. Part of the invitation link of a meetings-only room.' }),
		sequence: Type.Number({ description: 'Counts the changes, for calendar updates (iCalendar `SEQUENCE`). Set by the server: every patch adds one, and a value sent is replaced.' }),
		status: { ...MeetingStatus, description: '`CONFIRMED` when created. A patch to `CANCELLED` sends the attendees a cancellation (when the tenant has invitations switched on), and the meeting no longer counts for `upcomingForMe`.' },
		rrule: Type.Optional(Type.String({
			maxLength: RRULE_MAX_LENGTH,
			pattern: RRULE_PATTERN,
			description: [
				'Repeat rule (iCalendar `RRULE`, one line), for example `FREQ=WEEKLY;COUNT=10`. `FREQ` is `DAILY`, `WEEKLY`, `MONTHLY` or',
				'`YEARLY`, followed by any of `INTERVAL` (1 to 999), `COUNT` (1 to 9999), `UNTIL` (a date before 2100), `BYDAY` and',
				'`WKST`. It must have `COUNT` or `UNTIL`, and `BYDAY` goes with `FREQ=DAILY` only when the interval is 1. A rule',
				'stored before these limits is left out of answers, and the meeting shows as a single one.'
			].join(' ')
		})),
		recurrenceEnd: Type.Optional(Type.Number({ description: 'End of a recurring meeting, in milliseconds since 1970-01-01 UTC, as the client writes it; the server does not derive it from `rrule`. `upcomingForMe` counts a meeting while this is later than now or not set.' })),
		recurrenceCount: Type.Optional(Type.Number({ description: 'Number of occurrences, as the client writes it. Not used by the server.' })),
		lastActiveAt: Type.Optional(Type.Union([ Type.Number(), Type.Null() ], { description: 'Kept by the server, never sent.' })),
		createdAt: Type.Number({ description: 'Creation time, in milliseconds since 1970-01-01 UTC. Set by the server.' }),
		updatedAt: Type.Number({ description: 'Time of the last change, in milliseconds since 1970-01-01 UTC. Set by the server.' }),

		// virtuals
		room: Type.Optional(Type.Any({ description: 'The meeting\'s room. For those who manage the room (its owners, the tenant\'s admins and owners, super admins) the whole room as `rooms` gives it; for anyone else only `id`, `name` and `meetingsOnly`.' })),
		attendees: Type.Optional(Type.Array(Type.Any(), { description: 'The meeting\'s attendees with their addresses and answers, as `meetingAttendees` gives them, for everyone who sees the meeting, its attendees included.' })),
		tokenWindow: Type.Optional(Type.Any({ description: 'Only in the answer to a query for one `meetingToken` (a plain value): `{ state, startsAt, endsAt }`, with `state` one of `early`, `open` and `over`.' })),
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
