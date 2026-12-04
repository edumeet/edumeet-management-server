import { resolve } from '@feathersjs/schema';
import { Type, getValidator, querySyntax, StringEnum } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';
import { hmacToken } from '../../invites/crypto';

export const Partstat = StringEnum([ 'NEEDS-ACTION', 'ACCEPTED', 'DECLINED', 'TENTATIVE' ]);

export const meetingAttendeeSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the entry, assigned by the server.' }),
		meetingId: Type.Integer({ description: 'The meeting.' }),
		userId: Type.Optional(Type.Integer({ description: 'The user, when the attendee is a user of the tenant. Unset for someone invited by address only.' })),
		email: Type.String({ format: 'email', maxLength: 254, description: 'Where the invitation goes. Stored in lower case; once per meeting.' }),
		name: Type.Optional(Type.String({ maxLength: 200, description: 'Name shown in the invitation.' })),
		partstat: { ...Partstat, description: 'The attendee\'s answer: `NEEDS-ACTION` until they reply. A reply by mail sets it when the tenant\'s invitation settings include a mailbox (IMAP). For a recurring meeting, answers for single occurrences are in `meetingOccurrenceRsvps`.' },
		rsvpToken: Type.String({ description: 'Kept by the server, never sent.' }),
		lastNotifiedSequence: Type.Number({ description: 'The meeting `sequence` the attendee last got an invitation or update for; -1 before the first.' }),
		replyDtstamp: Type.Optional(Type.Union([ Type.Number(), Type.Null() ], { description: 'Time stamp (DTSTAMP) of the last reply read, in milliseconds since 1970-01-01 UTC. An older reply is ignored.' })),
		replySequence: Type.Optional(Type.Union([ Type.Number(), Type.Null() ], { description: 'The meeting `sequence` the last reply was for.' })),
		createdAt: Type.Number({ description: 'Creation time, in milliseconds since 1970-01-01 UTC. Set by the server.' }),
		updatedAt: Type.Number({ description: 'Time of the last change, in milliseconds since 1970-01-01 UTC. Set by the server.' }),
	},
	{ $id: 'MeetingAttendee', additionalProperties: false }
);
export type MeetingAttendee = Static<typeof meetingAttendeeSchema>
export const meetingAttendeeResolver = resolve<MeetingAttendee, HookContext>({});

export const meetingAttendeeExternalResolver = resolve<MeetingAttendee, HookContext>({
	// rsvpToken is a per-attendee secret used to validate inbound REPLY matching — never expose
	rsvpToken: async () => undefined,
});

export const meetingAttendeeDataSchema = Type.Omit(
	meetingAttendeeSchema,
	[ 'id', 'partstat', 'rsvpToken', 'lastNotifiedSequence', 'replyDtstamp', 'replySequence', 'createdAt', 'updatedAt' ],
	{ $id: 'MeetingAttendeeData', additionalProperties: false }
);
export type MeetingAttendeeData = Static<typeof meetingAttendeeDataSchema>
export const meetingAttendeeDataValidator = getValidator(meetingAttendeeDataSchema, dataValidator);
export const meetingAttendeeDataResolver = resolve<MeetingAttendee, HookContext>({
	email: async (value) => value?.toLowerCase(),
	partstat: async () => 'NEEDS-ACTION' as const,
	// The token is reserved for an RSVP-by-link flow that does not exist yet. Nothing verifies
	// it, so a missing secret must not block attendee creation; the column is nullable and
	// its unique constraint tolerates NULLs on both Postgres and MySQL.
	rsvpToken: async (_value, data, context) => {
		const invites = context.app.get('invites');

		if (!invites?.rsvpTokenSecret) return undefined;

		const meetingId = (data as { meetingId?: number }).meetingId;
		const email = (data as { email?: string }).email;

		if (!meetingId || !email)
			throw new Error('meetingId and email required');

		return hmacToken(meetingId, email, invites.rsvpTokenSecret);
	},
	lastNotifiedSequence: async () => -1,
	createdAt: async () => Date.now(),
	updatedAt: async () => Date.now()
});

export const meetingAttendeePatchSchema = Type.Partial(
	Type.Omit(meetingAttendeeSchema, [ 'id', 'meetingId', 'rsvpToken', 'createdAt' ]),
	{ $id: 'MeetingAttendeePatch' }
);
export type MeetingAttendeePatch = Static<typeof meetingAttendeePatchSchema>
export const meetingAttendeePatchValidator = getValidator(meetingAttendeePatchSchema, dataValidator);
export const meetingAttendeePatchResolver = resolve<MeetingAttendee, HookContext>({
	email: async (value) => value?.toLowerCase(),
	updatedAt: async () => Date.now()
});

export const meetingAttendeeQueryProperties = Type.Pick(
	meetingAttendeeSchema,
	[ 'id', 'meetingId', 'userId', 'email' ]
);
export const meetingAttendeeQuerySchema = Type.Intersect(
	[
		querySyntax(meetingAttendeeQueryProperties),
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type MeetingAttendeeQuery = Static<typeof meetingAttendeeQuerySchema>
export const meetingAttendeeQueryValidator = getValidator(meetingAttendeeQuerySchema, queryValidator);
export const meetingAttendeeQueryResolver = resolve<MeetingAttendeeQuery, HookContext>({});
