import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };

describe('room names', () => {
	const stamp = `room-names-${Date.now()}`;
	let tenant: number;
	let user: number;
	const created: number[] = [];

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const svc = (path: string) => app.service(path as any) as any;
	const as = (roles: string[]): Params => ({
		provider: 'rest',
		authenticated: true,
		user: { id: user, tenantId: tenant, tenantAdmin: false, tenantOwner: false, roles },
		query: {},
	}) as unknown as Params;
	const create = async (data: Record<string, unknown>, params: Params) => {
		const room = await svc('rooms').create(data, params);

		created.push(Number(room.id));

		return room;
	};

	before(async () => {
		tenant = Number((await svc('tenants').create({ name: stamp, description: 'names' }, internal)).id);
		user = Number((await svc('users').create({ email: `${stamp}@example.edu`, password: 'Pw-for-tests-1', tenantId: tenant }, internal)).id);
	});

	after(async () => {
		for (const id of created) {
			await svc('rooms').remove(id, internal)
				.catch(() => undefined);
		}
		if (user) await svc('users').remove(user, internal);
		if (tenant) await svc('tenants').remove(tenant, internal);
	});

	it('drops spaces at the start and the end and keeps those inside', async () => {
		const room = await create({ name: `  ${stamp} Weekly Meeting \t` }, as([]));

		assert.strictEqual(room.name, `${stamp} weekly meeting`);
	});

	it('does the same for a room a super admin creates', async () => {
		const room = await create({ name: ` ${stamp}-Admin `, tenantId: tenant }, as([ 'super-admin' ]));

		assert.strictEqual(room.name, `${stamp}-admin`);
	});

	it('refuses a name that is empty or only spaces', async () => {
		const before = await svc('rooms').find({ ...internal, query: { tenantId: tenant }, paginate: false });

		for (const name of [ '', '   ', ' \t ' ]) {
			await assert.rejects(create({ name }, as([])), { name: 'BadRequest' });
			await assert.rejects(create({ name, tenantId: tenant }, as([ 'super-admin' ])), { name: 'BadRequest' });
		}

		const after = await svc('rooms').find({ ...internal, query: { tenantId: tenant }, paginate: false });

		assert.strictEqual(after.length, before.length);
	});

	it('gives a padded copy of an existing name no room of its own', async () => {
		await create({ name: `${stamp}-taken` }, as([]));

		await assert.rejects(create({ name: ` ${stamp}-taken ` }, as([])));

		const rooms = await svc('rooms').find({ ...internal, query: { tenantId: tenant, name: `${stamp}-taken` }, paginate: false });

		assert.strictEqual(rooms.length, 1);
	});
});
