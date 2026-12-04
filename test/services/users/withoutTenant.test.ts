// A signed-in user who belongs to no tenant (and is no super admin) sees only themselves in
// `users`, over HTTP as any client would ask. Users of a tenant keep seeing their own tenant.
import assert from 'assert';
import axios from 'axios';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };
const port = app.get('port');
const appUrl = `http://${app.get('host')}:${port}`;
const stamp = `notenant-${Date.now()}`;
const password = 'Pw-for-no-tenant-1';

describe('users: a user without a tenant, over HTTP', () => {
	let tenantA: number;
	let tenantB: number;
	const ids: Record<string, number> = {};
	const tokens: Record<string, string> = {};
	const emailOf = (who: string) => `${stamp}-${who}@example.edu`;

	const call = async (method: 'get' | 'post' | 'patch', path: string, token: string, opts: { params?: unknown; data?: unknown } = {}) => {
		const res = await axios.request({
			method,
			url: `${appUrl}/${path}`,
			params: opts.params,
			data: opts.data,
			headers: { Authorization: `Bearer ${token}` },
			validateStatus: () => true
		});

		return { status: res.status, data: res.data };
	};
	const rowsOf = (data: { data?: Array<Record<string, unknown>> }) => data.data ?? [];

	before(async function() {
		// Five users, three of them signed in with a password hash check: slow on a busy machine.
		// eslint-disable-next-line no-invalid-this
		this.timeout(20000);

		tenantA = Number((await app.service('tenants').create({ name: `${stamp}-A`, description: 'A' }, internal)).id);
		tenantB = Number((await app.service('tenants').create({ name: `${stamp}-B`, description: 'B' }, internal)).id);

		const users: Record<string, { tenantId?: number; roles?: string[] }> = {
			loner: {},
			otherLoner: {},
			userA: { tenantId: tenantA },
			userB: { tenantId: tenantB },
			superNoTenant: { roles: [ 'super-admin' ] }
		};

		for (const [ who, data ] of Object.entries(users)) {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			ids[who] = Number((await app.service('users').create({ email: emailOf(who), password, ...data } as any, internal)).id);
		}
		await app.listen(port);
		for (const who of [ 'loner', 'userA', 'superNoTenant' ]) {
			tokens[who] = (await app.service('authentication').create({ strategy: 'local', email: emailOf(who), password })).accessToken;
		}
	});

	after(async () => {
		const knex = app.get('postgresqlClient');

		await knex('users').where('email', 'like', `${stamp}%`)
			.delete();
		await knex('tenants').whereIn('id', [ tenantA, tenantB ])
			.delete();
		await app.teardown();
	});

	it('lists only themselves', async () => {
		const cases: Array<[ Record<string, unknown>, number[] ]> = [
			[ { $limit: 50 }, [ ids.loner ] ],
			[ { tenantId: tenantB }, [] ],
			[ { id: { $in: [ ids.userA, ids.userB, ids.otherLoner ] } }, [ ids.loner ] ]
		];

		for (const [ params, expected ] of cases) {
			const res = await call('get', 'users', tokens.loner, { params });

			assert.strictEqual(res.status, 200);
			assert.deepStrictEqual(rowsOf(res.data).map((r) => Number(r.id)), expected, JSON.stringify(params));
		}
	});

	it('does not find users of a tenant, or other users without a tenant, by their e-mail address', async () => {
		for (const who of [ 'userA', 'userB', 'otherLoner', 'superNoTenant' ]) {
			const res = await call('get', 'users', tokens.loner, { params: { email: emailOf(who) } });

			assert.strictEqual(res.status, 200);
			assert.strictEqual(rowsOf(res.data).length, 0, who);
		}
	});

	it('gets only themselves', async () => {
		assert.strictEqual((await call('get', `users/${ids.loner}`, tokens.loner)).status, 200);
		for (const who of [ 'userA', 'userB', 'otherLoner', 'superNoTenant' ]) {
			assert.strictEqual((await call('get', `users/${ids[who]}`, tokens.loner)).status, 404, who);
		}
	});

	it('cannot store another user as resolved, so never sees their name', async () => {
		await call('get', 'users', tokens.loner, { params: { email: emailOf('userA') } });

		const res = await call('post', 'resolvedUsers', tokens.loner, { data: { resolvedUserId: ids.userA } });

		assert.strictEqual(res.status, 403);
	});

	it('can still change their own name', async () => {
		const res = await call('patch', `users/${ids.loner}`, tokens.loner, { data: { name: 'Loner' } });

		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.data.name, 'Loner');
	});

	it('leaves users of a tenant and super admins without a tenant as they were', async () => {
		const own = await call('get', 'users', tokens.userA, { params: { $limit: 50 } });

		assert.deepStrictEqual(rowsOf(own.data).map((r) => Number(r.id)), [ ids.userA ]);
		assert.strictEqual((await call('get', 'users', tokens.userA, { params: { email: emailOf('userB') } })).data.total, 0);

		const all = await call('get', 'users', tokens.superNoTenant, { params: { id: { $in: [ ids.userA, ids.userB, ids.loner ] } } });

		const byId = (a: number, b: number) => a - b;
		const seen = rowsOf(all.data).map((r) => Number(r.id));

		assert.deepStrictEqual(seen.sort(byId), [ ids.userA, ids.userB, ids.loner ].sort(byId));
	});
});
