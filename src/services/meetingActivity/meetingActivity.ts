import { authenticate } from '@feathersjs/authentication';
import { BadRequest } from '@feathersjs/errors';
import type { Params } from '@feathersjs/feathers';
import { Type } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { Application } from '../../declarations';
import { checkPermissions } from '../../hooks/checkPermissions';

export const meetingActivityPath = 'meeting-activity';
export const meetingActivityMethods = [ 'create' ] as const;

// For the API reference and the types below; the body is checked by hand in create.
export const meetingActivityDataSchema = Type.Object(
	{
		roomId: Type.Union([ Type.Integer(), Type.String() ], { description: 'The room the meeting is in.' }),
		meetingToken: Type.String({ description: 'The meeting\'s `meetingToken`, from the meeting link.' })
	},
	{ $id: 'MeetingActivityData', additionalProperties: false }
);
export type MeetingActivityData = Static<typeof meetingActivityDataSchema>

export const meetingActivityResultSchema = Type.Object(
	{
		updated: Type.Integer({ description: 'Number of meetings marked: 1, or 0 when no meeting of the room has that token.' })
	},
	{ $id: 'MeetingActivityResult', additionalProperties: false }
);
export type MeetingActivityResult = Static<typeof meetingActivityResultSchema>

declare module '../../declarations' {
	interface ServiceTypes {
		// eslint-disable-next-line no-unused-vars
		[meetingActivityPath]: { create(_data: MeetingActivityData, _params?: Params): Promise<MeetingActivityResult> };
	}
}

// The room server reports that a meeting's room is in use. The time is bookkeeping, not part of
// the meeting's editable data: written straight to the table, so no hook bumps the sequence or
// sends the invitation again.
export const meetingActivity = (app: Application) => {
	app.use(meetingActivityPath, {
		async create(data: MeetingActivityData): Promise<MeetingActivityResult> {
			const roomId = Number(data?.roomId);

			if (!Number.isInteger(roomId) || roomId <= 0) throw new BadRequest('roomId required');
			if (typeof data.meetingToken !== 'string' || !data.meetingToken) throw new BadRequest('meetingToken required');

			const updated = await app.get('postgresqlClient')('meetings')
				.where({ roomId, meetingToken: data.meetingToken })
				.update({ lastActiveAt: Date.now() });

			return { updated: Number(updated) };
		}
	}, { methods: [ ...meetingActivityMethods ], events: [] });

	app.service(meetingActivityPath).hooks({
		around: {
			all: [ authenticate('jwt') ]
		},
		before: {
			all: [ checkPermissions({ roles: [ 'super-admin', 'edumeet-server' ] }) ]
		}
	});
};
