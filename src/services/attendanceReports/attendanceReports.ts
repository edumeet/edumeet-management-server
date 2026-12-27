import { authenticate } from '@feathersjs/authentication';
import { BadRequest } from '@feathersjs/errors';
import type { Params } from '@feathersjs/feathers';
import { hooks as schemaHooks } from '@feathersjs/schema';
import { Type, getValidator } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { Application } from '../../declarations';
import { checkPermissions } from '../../hooks/checkPermissions';
import { strictId } from '../../hooks/strictId';
import { MEETING_TIME_MAX, MEETING_TIME_MIN } from '../../invites/rrulePolicy';
import { dataValidator } from '../../validators';
import { plannedTitle } from './plannedTitle';

export const attendanceReportPath = 'attendance-reports';
export const attendanceReportMethods = [ 'create' ] as const;

export const ATTENDANCE_REPORT_MAX_PEOPLE = 5000;
const NAME_MAX_LENGTH = 200;
const DAY_MS = 24 * 60 * 60_000;

const id = (description: string) => Type.Union([ Type.Integer(), Type.String() ], { description });
const uniqueId = (description: string) => Type.String({ minLength: 1, maxLength: 64, description });
const time = (description: string) => Type.Integer({ minimum: MEETING_TIME_MIN, maximum: MEETING_TIME_MAX, description: `${description}, in milliseconds since 1970-01-01 UTC.` });

export const attendanceReportDataSchema = Type.Object(
	{
		roomId: id('The room the meeting is in.'),
		sessionId: uniqueId('The room server\'s id of this meeting: from the first person who joins until the last one leaves. All reports with the same id go into one list.'),
		startedAt: time('When the meeting started'),
		endedAt: Type.Optional(time('When the last person left; only in the last report')),
		meetingToken: Type.Optional(Type.String({ minLength: 1, maxLength: 64, description: 'In a meetings-only room, the `meetingToken` of the meeting.' })),
		people: Type.Array(Type.Object(
			{
				stayId: uniqueId('The room server\'s id of this stay, from joining to leaving. A later report with the same id replaces it.'),
				userId: Type.Optional(id('The user, for someone who is signed in. The server adds the name and the e-mail address of the account.')),
				name: Type.String({ description: 'The name the person uses in the meeting.' }),
				joinedAt: time('When the person joined'),
				leftAt: Type.Optional(time('When the person left; not set while they are in the meeting'))
			},
			{ additionalProperties: false }
		), { maxItems: ATTENDANCE_REPORT_MAX_PEOPLE, description: 'The stays that are new or changed since the last report.' })
	},
	{ $id: 'AttendanceReportData', additionalProperties: false }
);
export type AttendanceReportData = Static<typeof attendanceReportDataSchema>
const attendanceReportDataValidator = getValidator(attendanceReportDataSchema, dataValidator);

export const attendanceReportResultSchema = Type.Object(
	{
		kept: Type.Boolean({ description: '`false` when nothing is stored: the tenant or the room keeps no attendance lists, or there is no such room. The room server need not report this meeting again.' })
	},
	{ $id: 'AttendanceReportResult', additionalProperties: false }
);
export type AttendanceReportResult = Static<typeof attendanceReportResultSchema>

declare module '../../declarations' {
	interface ServiceTypes {
		// eslint-disable-next-line no-unused-vars
		[attendanceReportPath]: { create(_data: AttendanceReportData, _params?: Params): Promise<AttendanceReportResult> };
	}
}

const storedName = (name: string): string => {
	const text = name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();

	return Array.from(text).slice(0, NAME_MAX_LENGTH)
		.join('') || 'Guest';
};

export const attendanceReport = (app: Application) => {
	const listOf = async (roomId: number, sessionId: string): Promise<{ id: number | string } | undefined> => {
		const list = await app.get('postgresqlClient')('attendanceLists').where({ sessionId })
			.first('id', 'roomId');

		if (list && String(list.roomId) !== String(roomId)) throw new BadRequest('sessionId belongs to another room');

		return list;
	};

	const openList = async (roomId: number, tenantId: number | string | null, report: AttendanceReportData, now: number) => {
		const db = app.get('postgresqlClient');
		const defaults = tenantId === null ? undefined : await db('defaults').where({ tenantId })
			.first('attendanceDays');
		const days = Number(defaults?.attendanceDays ?? 0);

		if (days < 1) return undefined;

		await db('attendanceLists')
			.insert({
				sessionId: report.sessionId,
				roomId,
				title: await plannedTitle(db, roomId, report.startedAt, report.meetingToken),
				startedAt: report.startedAt,
				lastSeenAt: now,
				expiresAt: report.startedAt + (days * DAY_MS)
			})
			.onConflict('sessionId')
			.ignore();

		return listOf(roomId, report.sessionId);
	};

	const accountsOf = async (people: AttendanceReportData['people'], tenantId: number | string | null) => {
		const ids = [ ...new Set(people.filter(({ userId }) => userId !== undefined).map(({ userId }) => strictId(userId, 'userId'))) ];

		if (ids.length === 0) return new Map();

		const users = await app.get('postgresqlClient')('users').whereIn('id', ids)
			.select('id', 'tenantId', 'name', 'email');

		return new Map(users
			.filter((user) => user.tenantId === null || String(user.tenantId) === String(tenantId))
			.map((user) => [ String(user.id), user ]));
	};

	app.use(attendanceReportPath, {
		async create(report: AttendanceReportData): Promise<AttendanceReportResult> {
			const db = app.get('postgresqlClient');
			const now = Date.now();
			const roomId = strictId(report.roomId, 'roomId');
			const room = await db('rooms').where({ id: roomId })
				.first('tenantId', 'attendanceEnabled');

			if (!room) return { kept: false };

			const list = await listOf(roomId, report.sessionId)
				?? (room.attendanceEnabled ? await openList(roomId, room.tenantId, report, now) : undefined);

			if (!list) return { kept: false };

			const accounts = await accountsOf(report.people, room.tenantId);
			const rows = new Map(report.people.map((person) => {
				const account = person.userId === undefined ? undefined : accounts.get(String(strictId(person.userId, 'userId')));

				return [ person.stayId, {
					attendanceListId: list.id,
					stayId: person.stayId,
					userId: account?.id ?? null,
					name: storedName(person.name),
					accountName: account?.name ?? null,
					email: account?.email ?? null,
					joinedAt: person.joinedAt,
					leftAt: person.leftAt ?? null
				} ];
			}));

			const store = async (stays: Array<{ userId: number | string | null }>, changing: string[]) => {
				if (stays.length > 0)
					await db('attendances').insert(stays)
						.onConflict([ 'attendanceListId', 'stayId' ])
						.merge(changing);
			};
			const stays = [ ...rows.values() ];

			await store(stays.filter(({ userId }) => userId !== null), [ 'userId', 'name', 'accountName', 'email', 'leftAt' ]);
			await store(stays.filter(({ userId }) => userId === null), [ 'name', 'leftAt' ]);

			await db('attendanceLists').where({ id: list.id })
				.update({ lastSeenAt: now, ...(report.endedAt === undefined ? {} : { endedAt: report.endedAt }) });

			return { kept: true };
		}
	}, { methods: [ ...attendanceReportMethods ], events: [] });

	app.service(attendanceReportPath).hooks({
		around: {
			all: [ authenticate('jwt') ]
		},
		before: {
			all: [ checkPermissions({ roles: [ 'super-admin', 'edumeet-server' ] }) ],
			create: [ schemaHooks.validateData(attendanceReportDataValidator) ]
		}
	});
};
