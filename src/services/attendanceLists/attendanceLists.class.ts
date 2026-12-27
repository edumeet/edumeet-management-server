import { Forbidden, NotFound } from '@feathersjs/errors';
import type { Id, Paginated, Params } from '@feathersjs/feathers';

import type { Application } from '../../declarations';
import { isSuperAdmin } from '../../hooks/accessDecision';
import { strictId } from '../../hooks/strictId';
import type { AttendanceList, AttendanceListQuery } from './attendanceLists.schema';
import { AttendanceRow, listEnd, peopleOf } from './people';

export type AttendanceListParams = Params<AttendanceListQuery>

interface ListRow {
	id: number | string;
	roomId: number | string;
	title: string | null;
	startedAt: number | string;
	lastSeenAt: number | string;
	endedAt: number | string | null;
	expiresAt: number | string;
}

export class AttendanceListService {
	// eslint-disable-next-line no-unused-vars
	constructor(private readonly app: Application) {}

	private get db() {
		return this.app.get('postgresqlClient');
	}

	private async mayRead(roomId: number, params?: Params): Promise<boolean> {
		if (!params?.provider) return true;

		const { user } = params;

		if (!user) return false;

		if (isSuperAdmin(user.roles)) return true;

		const room = await this.db('rooms').where({ id: roomId })
			.first('tenantId');

		if (!room || String(room.tenantId ?? '') !== String(user.tenantId ?? '')) return false;
		if (user.tenantAdmin || user.tenantOwner) return true;

		return Boolean(await this.db('roomOwners').where({ roomId, userId: user.id })
			.first('id'));
	}

	private async rowsByList(ids: Array<number | string>): Promise<Map<string, AttendanceRow[]>> {
		const byList = new Map<string, AttendanceRow[]>(ids.map((id) => [ String(id), [] ]));

		if (ids.length === 0) return byList;

		const rows: Array<AttendanceRow & { attendanceListId: number | string }> = await this.db('attendances')
			.whereIn('attendanceListId', ids)
			.orderBy([ 'joinedAt', 'id' ]);

		for (const row of rows) byList.get(String(row.attendanceListId))?.push(row);

		return byList;
	}

	private toList(row: ListRow, rows: AttendanceRow[], now: number): AttendanceList & Required<Pick<AttendanceList, 'people'>> {
		const people = peopleOf(rows, row, now);

		return {
			id: Number(row.id),
			roomId: Number(row.roomId),
			title: row.title,
			startedAt: Number(row.startedAt),
			endedAt: listEnd(row, now),
			expiresAt: Number(row.expiresAt),
			peopleCount: people.length,
			people
		};
	}

	async find(params: AttendanceListParams): Promise<Paginated<AttendanceList>> {
		const { roomId, $limit, $skip: skip = 0 } = params.query as AttendanceListQuery;
		const { default: defaultLimit = 10, max = 100 } = this.app.get('paginate') ?? {};
		const limit = Math.min($limit ?? defaultLimit, max);
		const now = Date.now();

		if (!await this.mayRead(roomId, params)) throw new Forbidden('You are not an owner of this room');

		const kept = () => this.db('attendanceLists').where({ roomId })
			.where('expiresAt', '>', now);
		const [ { total } ] = await kept().count({ total: '*' });
		const lists: ListRow[] = limit === 0
			? []
			: await kept().orderBy([ { column: 'startedAt', order: 'desc' }, { column: 'id', order: 'desc' } ])
				.limit(limit)
				.offset(skip);
		const rows = await this.rowsByList(lists.map(({ id }) => id));

		return {
			total: Number(total),
			limit,
			skip,
			data: lists.map((list) => {
				const { people, ...summary } = this.toList(list, rows.get(String(list.id)) ?? [], now);

				return { ...summary, peopleCount: people.length };
			})
		};
	}

	async get(id: Id, params?: Params): Promise<AttendanceList> {
		const listId = strictId(id);
		const now = Date.now();
		const list: ListRow | undefined = await this.db('attendanceLists')
			.where({ id: listId })
			.where('expiresAt', '>', now)
			.first();

		if (!list || !await this.mayRead(Number(list.roomId), params)) throw new NotFound(`No record found for id '${listId}'`);

		return this.toList(list, (await this.rowsByList([ list.id ])).get(String(list.id)) ?? [], now);
	}
}
