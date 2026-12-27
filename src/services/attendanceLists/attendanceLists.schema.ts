import { Type, getValidator } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import { queryValidator } from '../../validators';

const time = (description: string) => Type.Integer({ description: `${description}, in milliseconds since 1970-01-01 UTC.` });

const attendancePersonSchema = Type.Object(
	{
		name: Type.String({ description: 'The name the person last used in the meeting. Everyone can type and change it.' }),
		guest: Type.Boolean({ description: '`true` for someone who was not signed in: nobody has checked the name.' }),
		accountName: Type.Union([ Type.String(), Type.Null() ], { description: 'The name of the account the person was signed in with; `null` for a guest.' }),
		email: Type.Union([ Type.String(), Type.Null() ], { description: 'The e-mail address of that account at the time of the meeting; `null` for a guest.' }),
		stays: Type.Array(Type.Object({
			joinedAt: time('When the person joined'),
			leftAt: Type.Union([ Type.Integer(), Type.Null() ], { description: 'When the person left, in the same unit; `null` while they are in the meeting.' })
		}), { description: 'When the person was in the meeting. An absence of up to a minute is not shown.' }),
		seconds: Type.Integer({ description: 'How long the person was in the meeting altogether. Two devices at the same time count once.' })
	},
	{ additionalProperties: false }
);

export const attendanceListSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the list, assigned by the server.' }),
		roomId: Type.Integer({ description: 'The room.' }),
		title: Type.Union([ Type.String(), Type.Null() ], { description: 'Title of the scheduled meeting the list belongs to; `null` when none was planned in the room at that time.' }),
		startedAt: time('When the first person joined'),
		endedAt: Type.Union([ Type.Integer(), Type.Null() ], { description: 'When the last person left, in the same unit; `null` while the meeting is running.' }),
		expiresAt: time('When the list is deleted'),
		peopleCount: Type.Integer({ description: 'Number of people in the list.' }),
		people: Type.Optional(Type.Array(attendancePersonSchema, { description: 'The people, in the order they joined. Only when one list is requested by its id.' }))
	},
	{ $id: 'AttendanceList', additionalProperties: false }
);
export type AttendanceList = Static<typeof attendanceListSchema>

export const attendanceListQuerySchema = Type.Object(
	{
		roomId: Type.Integer({ minimum: 1, description: 'The room whose lists are wanted. Required.' }),
		$limit: Type.Optional(Type.Integer({ minimum: 0, description: 'The most lists to return.' })),
		$skip: Type.Optional(Type.Integer({ minimum: 0, description: 'How many lists to skip.' }))
	},
	{ $id: 'AttendanceListQuery', additionalProperties: false }
);
export type AttendanceListQuery = Static<typeof attendanceListQuerySchema>
export const attendanceListQueryValidator = getValidator(attendanceListQuerySchema, queryValidator);
