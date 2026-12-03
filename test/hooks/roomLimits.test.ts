import assert from 'assert';
import axios from 'axios';
import type { Server } from 'http';
import { app } from '../../src/app';

// The room limits of a tenant (defaults), for callers signed in through the real authentication
// service: a plain user, a tenant admin, a tenant owner and a super admin.
describe('room limits of a tenant', () => {
	const internal = { provider: undefined, query: {} };
	const stamp = `room-limits-${Date.now()}`;
	const password = 'Pw-for-tests-1';
	const knex = () => app.get('postgresqlClient');
	const idOf = (created: unknown) => Number((created as { id?: unknown })?.id);
	const tokens: Record<string, string> = {};
	let tenantId: number;
	let defaultsId: number;
	let roomNumber = 0;

	const signIn = async (who: string) => (await app.service('authentication').create({
		strategy: 'local',
		email: `${stamp}-${who}@example.edu`,
		password
	})).accessToken;

	const create = (who: string, data: Record<string, unknown> = {}) => app.service('rooms').create(
		{ name: `${stamp}-${++roomNumber}`, ...data } as never,
		{ provider: 'rest', authentication: { strategy: 'jwt', accessToken: tokens[who] } } as never
	);

	const setLimits = (limits: Record<string, number | null>) => knex()('defaults').where({ id: defaultsId })
		.update({ numberLimit: null, userManagedRoomNumberLimit: null, managerManagedRoomNumberLimit: null, ...limits });

	const refused = (message: string) => ({ code: 403, message });

	before(async function() {
		// Four users, each signed in with a password hash check: slow on a busy machine.
		// eslint-disable-next-line no-invalid-this
		this.timeout(20000);

		tenantId = idOf(await app.service('tenants').create({ name: stamp, description: 'room limits' }, internal));
		defaultsId = idOf(await app.service('defaults').create({ tenantId } as never, internal));

		for (const who of [ 'user', 'admin', 'owner', 'super' ]) {
			await app.service('users').create({
				email: `${stamp}-${who}@example.edu`,
				password,
				tenantId,
				...(who === 'super' ? { roles: [ 'super-admin' ] } : {})
			} as never, internal);
		}

		const userId = async (who: string) => Number(((await app.service('users').find({
			...internal,
			query: { email: `${stamp}-${who}@example.edu` },
			paginate: false
		} as never)) as unknown as { id: unknown }[])[0].id);

		await app.service('tenantAdmins').create({ tenantId, userId: await userId('admin') } as never, internal);
		await app.service('tenantOwners').create({ tenantId, userId: await userId('owner') } as never, internal);

		for (const who of [ 'user', 'admin', 'owner', 'super' ]) tokens[who] = await signIn(who);
	});

	afterEach(async () => {
		const rooms = (await knex()('rooms').where({ tenantId })
			.select('id')).map((row: { id: unknown }) => Number(row.id));

		await knex()('roomOwners').whereIn('roomId', rooms)
			.delete();
		await knex()('rooms').whereIn('id', rooms)
			.delete();
	});

	after(async () => {
		// Takes the users, the tenant admin and owner rows and the defaults with it.
		if (tenantId) await app.service('tenants').remove(tenantId, internal);
	});

	it('lets a user create as many rooms as their limit and refuses the next', async () => {
		await setLimits({ userManagedRoomNumberLimit: 2 });

		await create('user');
		await create('user');
		await assert.rejects(create('user'), refused('Room limit reached! (for this user)'));
	});

	it('holds a tenant admin to the manager limit, not to the user limit', async () => {
		await setLimits({ userManagedRoomNumberLimit: 1, managerManagedRoomNumberLimit: 2 });

		await create('admin');
		await create('admin');
		await assert.rejects(create('admin'), refused('Room limit reached! (for this user)'));
	});

	it('holds a tenant owner to the manager limit too', async () => {
		await setLimits({ userManagedRoomNumberLimit: 1, managerManagedRoomNumberLimit: 2 });

		await create('owner');
		await create('owner');
		await assert.rejects(create('owner'), refused('Room limit reached! (for this user)'));
	});

	it('does not hold a plain user to the manager limit', async () => {
		await setLimits({ userManagedRoomNumberLimit: 3, managerManagedRoomNumberLimit: 1 });

		await create('user');
		await create('user');
		await create('user');
	});

	it('counts the rooms of everyone in the tenant against the tenant limit', async () => {
		await setLimits({ numberLimit: 3 });

		await create('user');
		await create('user');
		await create('admin');
		await assert.rejects(create('admin'), refused('Room limit reached!'));
		await assert.rejects(create('user'), refused('Room limit reached!'));
	});

	it('does not limit super admins', async () => {
		await setLimits({ numberLimit: 1, userManagedRoomNumberLimit: 1, managerManagedRoomNumberLimit: 1 });

		await create('user');
		await create('super', { tenantId });
		await create('super', { tenantId });
	});

	it('takes no value as no limit', async () => {
		await setLimits({});

		await create('user');
		await create('user');
		await create('user');
	});

	it('takes 0 as no rooms: with a user limit of 0 only managers create rooms', async () => {
		await setLimits({ userManagedRoomNumberLimit: 0 });

		await assert.rejects(create('user'), refused('Room limit reached! (for this user)'));
		await create('admin');

		await setLimits({ numberLimit: 0 });
		await assert.rejects(create('admin'), refused('Room limit reached!'));
	});

	it('holds the limit for creates that arrive together, more of them than the pool has connections', async () => {
		await setLimits({ userManagedRoomNumberLimit: 2 });

		// knex's pool has 10 connections unless configured otherwise.
		const results = await Promise.allSettled(Array.from({ length: 15 }, () => create('user')));
		const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');

		assert.strictEqual(results.length - failed.length, 2);
		assert.ok(failed.every((r) => (r.reason as { code?: number })?.code === 403), String(failed[0]?.reason));
		assert.strictEqual(Number((await knex()('rooms').where({ tenantId })
			.count({ total: '*' }))[0].total), 2);
	}).timeout(20000);

	it('releases the lock of a refused create', async () => {
		await setLimits({ userManagedRoomNumberLimit: 1 });
		await create('user');
		await assert.rejects(create('user'), { code: 403 });

		// Waits for the lock if the refused create still held it.
		await setLimits({ userManagedRoomNumberLimit: 2 });
		await create('user');
	}).timeout(10000);

	describe('over HTTP', () => {
		const port = app.get('port');
		const url = `http://${app.get('host')}:${port}/rooms`;
		let server: Server | undefined;

		before(async () => {
			server = await app.listen(port);
		});

		after(async () => {
			await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
		});

		it('refuses a tenant admin beyond the manager limit with 403', async () => {
			await setLimits({ managerManagedRoomNumberLimit: 1 });

			const post = () => axios.post(url, { name: `${stamp}-${++roomNumber}` }, {
				headers: { Authorization: `Bearer ${tokens.admin}` },
				validateStatus: () => true
			});

			assert.strictEqual((await post()).status, 201);

			const second = await post();

			assert.strictEqual(second.status, 403);
			assert.strictEqual(second.data.message, 'Room limit reached! (for this user)');
		});
	});
});
