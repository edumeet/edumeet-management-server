import assert from 'assert';
import type { Params } from '@feathersjs/feathers';

import { app } from '../../../src/app';
import { removeExpiredAttendanceLists } from '../../../src/services/attendanceLists/cleanup';

const internal = { provider: undefined, query: {} };
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

describe('attendance lists', () => {
	const stamp = `attendance-${Date.now()}`;
	const now = Date.now();
	const startedAt = now - (60 * MINUTE);
	const ids: Record<string, number> = {};
	let sessions = 0;

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const svc = (path: string) => app.service(path as any) as any;
	const db = () => app.get('postgresqlClient');
	const as = (id: number, user: object = {}, query: object = {}): Params =>
		({ provider: 'rest', authenticated: true, user: { id, tenantId: ids.tenant, roles: [], ...user }, query }) as unknown as Params;
	const roomServer = (query: object = {}): Params => as(902, { tenantId: null, roles: [ 'edumeet-server' ] }, query);
	const report = (data: object, params: Params = roomServer()) => svc('attendance-reports').create({ roomId: ids.room, startedAt, people: [], ...data }, params);
	const session = () => `${stamp}-${sessions++}`;
	const stay = (stayId: string, name: string, more: object = {}) => ({ stayId, name, joinedAt: startedAt, ...more });
	const listsOf = async (roomId: number) => (await svc('attendanceLists').find(as(ids.owner, {}, { roomId }))).data;
	const listOf = async (sessionId: string) => {
		const row = await db()('attendanceLists').where({ sessionId })
			.first('id');

		return svc('attendanceLists').get(Number(row.id), as(ids.owner));
	};
	const user = async (name: string, tenantId: number) =>
		Number((await svc('users').create({ email: `${stamp}-${name}@example.edu`, name, password: 'Pw-for-tests-1', tenantId }, internal)).id);
	const room = async (name: string, tenantId: number, attendanceEnabled: boolean) =>
		Number((await svc('rooms').create({ name: `${stamp}-${name}`, tenantId, attendanceEnabled }, internal)).id);
	const allow = async (tenantId: number, attendanceDays: number | null) => {
		const entry = await db()('defaults').where({ tenantId })
			.first('id') ?? await svc('defaults').create({ tenantId }, internal);

		await svc('defaults').patch(Number(entry.id), { attendanceDays }, internal);
	};

	before(async () => {
		ids.tenant = Number((await svc('tenants').create({ name: stamp, description: 'A' }, internal)).id);
		ids.otherTenant = Number((await svc('tenants').create({ name: `${stamp}-other`, description: 'B' }, internal)).id);
		ids.owner = await user('owner', ids.tenant);
		ids.student = await user('student', ids.tenant);
		ids.stranger = await user('stranger', ids.otherTenant);
		ids.room = await room('course', ids.tenant, true);
		ids.quiet = await room('quiet', ids.tenant, false);
		ids.foreign = await room('foreign', ids.otherTenant, true);
		await svc('roomOwners').create({ roomId: ids.room, userId: ids.owner }, internal);
		await allow(ids.tenant, 180);
	});

	describe('reports of the room server', () => {
		it('keeps one list per meeting, with the account of who is signed in and only the name of a guest', async () => {
			const sessionId = session();

			assert.deepStrictEqual(await report({ sessionId, people: [ stay('a', 'Kate', { userId: String(ids.student) }), stay('b', 'Tom') ] }), { kept: true });
			assert.deepStrictEqual(await report({ sessionId, people: [ stay('b', 'Tom B', { leftAt: startedAt + (20 * MINUTE) }) ] }), { kept: true });

			const list = await listOf(sessionId);

			assert.strictEqual(list.roomId, ids.room);
			assert.strictEqual(list.startedAt, startedAt);
			assert.strictEqual(list.endedAt, null);
			assert.strictEqual(list.expiresAt, startedAt + (180 * DAY));
			assert.strictEqual(list.peopleCount, 2);
			assert.deepStrictEqual(
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				list.people.map((p: any) => [ p.name, p.guest, p.accountName, p.email, p.stays ]),
				[
					[ 'Kate', false, 'student', `${stamp}-student@example.edu`, [ { joinedAt: startedAt, leftAt: null } ] ],
					[ 'Tom B', true, null, null, [ { joinedAt: startedAt, leftAt: startedAt + (20 * MINUTE) } ] ]
				]
			);
		});

		it('takes the same report twice, and two first reports at once', async () => {
			const sessionId = session();
			const data = { sessionId, endedAt: now, people: [ stay('a', 'Kate', { userId: ids.student, leftAt: now }), stay('a', 'Kate', { userId: ids.student, leftAt: now }) ] };

			assert.deepStrictEqual(await Promise.all([ report(data), report(data) ]), [ { kept: true }, { kept: true } ]);
			assert.deepStrictEqual(await report(data), { kept: true });

			const list = await listOf(sessionId);

			assert.strictEqual(list.endedAt, now);
			assert.strictEqual(list.peopleCount, 1);
			assert.strictEqual(list.people[0].seconds, 60 * 60);
		});

		it('gives no e-mail address for a user of another tenant or one that does not exist', async () => {
			const sessionId = session();

			await report({ sessionId, people: [ stay('a', 'Ben', { userId: ids.stranger }), stay('b', 'Ann', { userId: 999999999 }) ] });

			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			assert.deepStrictEqual((await listOf(sessionId)).people.map((p: any) => [ p.name, p.guest, p.email ]), [ [ 'Ben', true, null ], [ 'Ann', true, null ] ]);
		});

		it('stores names with emoji and control characters, and cuts very long ones', async () => {
			const sessionId = session();

			await report({ sessionId, people: [ stay('a', 'Zoë 😀\u0000\n'), stay('b', '😀'.repeat(300)), stay('c', '  ') ] });

			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			assert.deepStrictEqual((await listOf(sessionId)).people.map((p: any) => p.name).sort(), [ 'Guest', 'Zoë 😀', '😀'.repeat(200) ].sort());
		});

		it('keeps nothing for a room without the setting, a tenant without days, or a room that is gone', async () => {
			const sessionId = session();

			assert.deepStrictEqual(await report({ sessionId, roomId: ids.quiet, people: [ stay('a', 'Kate') ] }), { kept: false });
			assert.deepStrictEqual(await report({ sessionId, roomId: ids.foreign, people: [ stay('a', 'Kate') ] }), { kept: false });
			assert.deepStrictEqual(await report({ sessionId, roomId: 999999999 }), { kept: false });
			assert.strictEqual(await db()('attendanceLists').where({ sessionId })
				.first('id'), undefined);
		});

		it('finishes a list that is running when the tenant switches lists off, and opens no new one', async () => {
			const running = session();
			const later = session();

			await report({ sessionId: running, people: [ stay('a', 'Kate') ] });
			await allow(ids.tenant, null);

			try {
				assert.deepStrictEqual(await report({ sessionId: running, endedAt: now, people: [ stay('a', 'Kate', { leftAt: now }) ] }), { kept: true });
				assert.deepStrictEqual(await report({ sessionId: later, people: [ stay('a', 'Kate') ] }), { kept: false });
			} finally {
				await allow(ids.tenant, 180);
			}

			assert.strictEqual((await listOf(running)).endedAt, now);
		});

		it('refuses a session of another room and a body that does not fit', async () => {
			const sessionId = session();

			await report({ sessionId });
			await assert.rejects(report({ sessionId, roomId: ids.quiet }), /another room/);
			await assert.rejects(report({}), { code: 400 });
			await assert.rejects(report({ sessionId, people: [ { stayId: 'a' } ] }), { code: 400 });
			await assert.rejects(report({ sessionId, people: [ stay('a', 'Kate', { userId: 'x' }) ] }), { code: 400 });
			await assert.rejects(report({ sessionId, people: [ stay('a', 'Kate', { email: 'made-up@example.edu' }) ] }), { code: 400 });
		});

		it('takes them from the room server only', async () => {
			for (const params of [ as(ids.owner), as(ids.student, { tenantAdmin: true }), { provider: 'rest', query: {} } as Params ])
				await assert.rejects(report({ sessionId: session() }, params));
		});
	});

	describe('title', () => {
		const plan = async (title: string, startsAt: number, more: object = {}) => {
			await db()('meetings').insert({
				roomId: ids.titles,
				tenantId: ids.tenant,
				organizerId: ids.owner,
				title,
				startsAt,
				endsAt: startsAt + (60 * MINUTE),
				timezone: 'UTC',
				locale: 'en',
				uid: `${stamp}-${title}`,
				meetingToken: `${stamp.slice(-10)}-${title}`,
				sequence: 0,
				status: 'CONFIRMED',
				createdAt: now,
				updatedAt: now,
				...more
			});
		};
		const titleOf = async (start: number, more: object = {}) => {
			const sessionId = session();

			await report({ sessionId, roomId: ids.titles, startedAt: start, ...more });

			return (await db()('attendanceLists').where({ sessionId })
				.first('title')).title;
		};
		const base = now - (20 * DAY);

		before(async () => {
			ids.titles = await room('titles', ids.tenant, true);
			await plan('single', base);
			await plan('cancelled', base + (3 * DAY), { status: 'CANCELLED' });
			await plan('weekly', base + DAY, { rrule: 'FREQ=WEEKLY;COUNT=10' });
		});

		it('is that of the meeting planned at that time, from half an hour before its start to its end', async () => {
			assert.strictEqual(await titleOf(base - (10 * MINUTE)), 'single');
			assert.strictEqual(await titleOf(base + (50 * MINUTE)), 'single');
			assert.strictEqual(await titleOf(base - (45 * MINUTE)), null);
			assert.strictEqual(await titleOf(base + (70 * MINUTE)), null);
		});

		it('is found for a later occurrence of a series, and not for a cancelled meeting', async () => {
			assert.strictEqual(await titleOf(base + (8 * DAY) - (5 * MINUTE)), 'weekly');
			assert.strictEqual(await titleOf(base + (9 * DAY)), null);
			assert.strictEqual(await titleOf(base + (3 * DAY)), null);
		});

		it('follows the meeting token where there is one', async () => {
			assert.strictEqual(await titleOf(base, { meetingToken: `${stamp.slice(-10)}-weekly` }), 'weekly');
		});

		it('stays when the meeting is deleted, and so does the list', async () => {
			const sessionId = session();

			await plan('deleted', base + (4 * DAY));
			await report({ sessionId, roomId: ids.titles, startedAt: base + (4 * DAY) });
			await db()('meetings').where({ roomId: ids.titles, title: 'deleted' })
				.delete();

			assert.strictEqual((await db()('attendanceLists').where({ sessionId })
				.first('title')).title, 'deleted');
		});
	});

	describe('reading', () => {
		let listId: number;

		before(async () => {
			const sessionId = session();

			await report({ sessionId, startedAt: now, people: [ stay('a', 'Kate', { userId: ids.student }) ] });
			listId = (await listOf(sessionId)).id;
		});

		it('gives an owner the lists of the room, the newest first, without the people', async () => {
			const page = await svc('attendanceLists').find(as(ids.owner, {}, { roomId: String(ids.room), $limit: '2' }));

			assert.strictEqual(page.data[0].id, listId);
			assert.strictEqual(page.data.length, 2);
			assert.ok(page.total > 2);
			assert.ok(page.data.every((list: object) => !('people' in list)));
			assert.strictEqual(page.data[0].peopleCount, 1);

			const next = await svc('attendanceLists').find(as(ids.owner, {}, { roomId: ids.room, $limit: 2, $skip: 2 }));

			assert.ok(next.data.every(({ id }: { id: number }) => id !== page.data[0].id && id !== page.data[1].id));
		});

		it('gives the admins of the tenant and a super admin the lists too', async () => {
			for (const who of [ { tenantAdmin: true }, { tenantOwner: true }, { tenantId: null, roles: [ 'super-admin' ] } ]) {
				assert.strictEqual((await svc('attendanceLists').find(as(ids.student, who, { roomId: ids.room }))).data[0].id, listId);
				assert.strictEqual((await svc('attendanceLists').get(listId, as(ids.student, who))).id, listId);
			}
		});

		it('refuses everyone else, also an owner row or an admin of another tenant', async () => {
			await db()('roomOwners').insert([ { roomId: ids.room, userId: ids.stranger } ]);

			const others: Array<[number, object]> = [
				[ ids.student, {} ],
				[ ids.stranger, { tenantId: ids.otherTenant } ],
				[ ids.stranger, { tenantId: ids.otherTenant, tenantAdmin: true } ],
				[ ids.stranger, { tenantId: ids.otherTenant, tenantOwner: true } ],
				[ ids.stranger, { tenantId: null, tenantAdmin: true } ]
			];

			for (const [ id, who ] of others) {
				await assert.rejects(svc('attendanceLists').find(as(id, who, { roomId: ids.room })), { code: 403 });
				await assert.rejects(svc('attendanceLists').get(listId, as(id, who)), { code: 404 });
			}

			await assert.rejects(svc('attendanceLists').get(listId, { provider: 'rest', query: {} }), { code: 401 });
		});

		it('lets nobody change or delete a list', async () => {
			for (const method of [ 'create', 'update', 'patch', 'remove' ]) assert.strictEqual(typeof svc('attendanceLists')[method], 'undefined', method);
		});

		it('needs one room in the query and takes nothing else', async () => {
			for (const query of [ {}, { roomId: { $in: [ ids.room, ids.quiet ] } }, { roomId: 'x' } ])
				await assert.rejects(svc('attendanceLists').find(as(ids.owner, {}, query)), { code: 400 });
		});
	});

	it('deletes a list with its people when its time is over, and does not show it before that', async () => {
		const sessionId = session();
		const keptId = session();

		await report({ sessionId, people: [ stay('a', 'Kate') ] });
		await report({ sessionId: keptId, people: [ stay('a', 'Kate') ] });
		const { id } = await listOf(sessionId);
		const kept = await listOf(keptId);

		await db()('attendanceLists').where({ id })
			.update({ expiresAt: now - 1 });

		await assert.rejects(svc('attendanceLists').get(id, as(ids.owner)), { code: 404 });
		assert.deepStrictEqual((await listsOf(ids.room)).map((list: { id: number }) => list.id).filter((other: number) => [ id, kept.id ].includes(other)), [ kept.id ]);

		assert.strictEqual(Number(await removeExpiredAttendanceLists(db())), 1);
		assert.strictEqual(await db()('attendances').where({ attendanceListId: id })
			.first('id'), undefined);
		assert.deepStrictEqual(await listOf(keptId), kept);
	});

	it('keeps the entry of a deleted account as it was, also when the meeting is still being reported', async () => {
		const leaver = await user('leaver', ids.tenant);
		const sessionId = session();
		const entry = async () => {
			const { name, guest, accountName, email, stays } = (await listOf(sessionId)).people[0];

			return { name, guest, accountName, email, leftAt: stays[0].leftAt };
		};
		const before = { name: 'Lee', guest: false, accountName: 'leaver', email: `${stamp}-leaver@example.edu`, leftAt: null };

		await report({ sessionId, people: [ stay('a', 'Lee', { userId: leaver }) ] });
		await svc('users').remove(leaver, internal);
		assert.deepStrictEqual(await entry(), before);

		await report({ sessionId, people: [ stay('a', 'Lee', { userId: leaver, leftAt: now }) ] });
		assert.deepStrictEqual(await entry(), { ...before, leftAt: now });
	});

	it('gives a guest who signs in during the meeting their account', async () => {
		const sessionId = session();

		await report({ sessionId, people: [ stay('a', 'Kate') ] });
		await report({ sessionId, people: [ stay('a', 'Kate', { userId: ids.student }), stay('b', 'Tom') ] });

		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		assert.deepStrictEqual((await listOf(sessionId)).people.map((p: any) => [ p.name, p.guest, p.accountName ]), [ [ 'Kate', false, 'student' ], [ 'Tom', true, null ] ]);
	});

	it('allows 1 to 365 days, and never 0', async () => {
		for (const days of [ 0, 366, 1.5 ]) await assert.rejects(allow(ids.tenant, days), { code: 400 });
		for (const days of [ 1, 365, 180 ]) await allow(ids.tenant, days);
	});
});
