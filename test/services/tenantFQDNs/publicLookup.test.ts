// Who may read tenantFQDNs over HTTP: a lookup of one exact host name is open to every caller
// (client, room server and dashboard ask before anyone signs in, sometimes with an old token);
// any other find and every get need a valid token and stay in the caller's tenant.
import assert from 'assert';
import axios from 'axios';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };
const port = app.get('port');
const appUrl = `http://${app.get('host')}:${port}`;
const stamp = `fqdnlookup-${Date.now()}`;
const password = 'Pw-for-fqdn-lookup-1';

interface Row { id: unknown; fqdn: string; tenantId: unknown; description?: string }

describe('tenantFQDNs lookup over HTTP', () => {
	let tenantA: number;
	let tenantB: number;
	let rowA: Row;
	let rowB: Row;
	const tokens: Record<string, string> = {};

	const call = async (method: 'get' | 'post', path: string, opts: { params?: unknown; data?: unknown; token?: string } = {}) => {
		const res = await axios.request({
			method,
			url: `${appUrl}/${path}`,
			params: opts.params,
			data: opts.data,
			headers: opts.token ? { Authorization: `Bearer ${opts.token}` } : {},
			validateStatus: () => true
		});

		return { status: res.status, data: res.data };
	};
	const rowsOf = (data: { data?: Row[] }) => (data.data ?? []);
	const tenantsOf = (data: { data?: Row[] }) => rowsOf(data).map((r) => Number(r.tenantId));

	before(async () => {
		tenantA = Number((await app.service('tenants').create({ name: `${stamp}-A`, description: 'A' }, internal)).id);
		tenantB = Number((await app.service('tenants').create({ name: `${stamp}-B`, description: 'B' }, internal)).id);
		rowA = await app.service('tenantFQDNs').create({ tenantId: tenantA, fqdn: `a-${stamp}.example.edu`, description: 'A internal note' }, internal) as Row;
		rowB = await app.service('tenantFQDNs').create({ tenantId: tenantB, fqdn: `b-${stamp}.example.edu`, description: 'B internal note' }, internal) as Row;

		const users: Record<string, { tenantId: number; roles?: string[] }> = {
			superAdmin: { tenantId: tenantA, roles: [ 'super-admin' ] },
			admin: { tenantId: tenantA },
			user: { tenantId: tenantA }
		};

		for (const [ who, data ] of Object.entries(users)) {
			const user = await app.service('users').create({ email: `${stamp}-${who}@example.edu`, password, ...data }, internal);

			if (who === 'admin') await app.service('tenantAdmins').create({ tenantId: tenantA, userId: Number(user.id) }, internal);
		}
		await app.listen(port);
		for (const who of Object.keys(users)) {
			tokens[who] = (await app.service('authentication').create({ strategy: 'local', email: `${stamp}-${who}@example.edu`, password })).accessToken;
		}
	});

	after(async () => {
		// Removing the tenants removes their host names and users.
		await app.service('tenants').remove(tenantA, internal);
		await app.service('tenants').remove(tenantB, internal);
		await app.teardown();
	});

	it('answers a lookup of one host name without a token, with id, host name and tenant only', async () => {
		const res = await call('get', 'tenantFQDNs', { params: { fqdn: rowB.fqdn, $limit: 1 } });

		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.data.total, 1);
		assert.deepStrictEqual(Object.keys(rowsOf(res.data)[0]).sort(), [ 'fqdn', 'id', 'tenantId' ]);
		assert.deepStrictEqual(tenantsOf(res.data), [ tenantB ]);
	});

	it('answers a lookup of an unknown host name with an empty list', async () => {
		const res = await call('get', 'tenantFQDNs', { params: { fqdn: `none-${stamp}.example.edu` } });

		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.data.total, 0);
	});

	it('answers the lookup the same with an invalid or a valid token of another tenant', async () => {
		for (const token of [ 'not-a-token', tokens.user, tokens.admin ]) {
			const res = await call('get', 'tenantFQDNs', { params: { fqdn: rowB.fqdn, $limit: 1 }, token });

			assert.strictEqual(res.status, 200);
			assert.deepStrictEqual(tenantsOf(res.data), [ tenantB ]);
			assert.strictEqual(rowsOf(res.data)[0].description, undefined);
		}
	});

	it('returns at most one row for a lookup, whatever $limit asks', async () => {
		const res = await call('get', 'tenantFQDNs', { params: { fqdn: rowA.fqdn, $limit: 50 } });

		assert.strictEqual(res.status, 200);
		assert.strictEqual(res.data.limit, 1);
	});

	it('refuses every other find without a token', async () => {
		const queries: unknown[] = [
			{},
			{ tenantId: tenantB },
			{ fqdn: '' },
			{ fqdn: { $ne: 'x' } },
			{ fqdn: { $in: [ rowA.fqdn, rowB.fqdn ] } },
			{ fqdn: [ rowA.fqdn, rowB.fqdn ] },
			{ fqdn: rowA.fqdn, tenantId: tenantB },
			{ fqdn: rowA.fqdn, $select: [ 'description' ] },
			{ fqdn: rowA.fqdn, $or: [ { tenantId: tenantB } ] }
		];

		for (const params of queries) {
			const res = await call('get', 'tenantFQDNs', { params });

			assert.strictEqual(res.status, 401, `${JSON.stringify(params)} answered ${res.status}`);
		}
	});

	it('refuses get without a token, also with an invalid one', async () => {
		assert.strictEqual((await call('get', `tenantFQDNs/${rowB.id}`)).status, 401);
		assert.strictEqual((await call('get', `tenantFQDNs/${rowB.id}`, { token: 'not-a-token' })).status, 401);
	});

	it('refuses a list with an invalid token', async () => {
		assert.strictEqual((await call('get', 'tenantFQDNs', { token: 'not-a-token' })).status, 401);
	});

	it('limits a signed-in list and get to the caller\'s tenant', async () => {
		for (const who of [ 'user', 'admin' ]) {
			const all = await call('get', 'tenantFQDNs', { token: tokens[who], params: { $limit: 50 } });

			assert.strictEqual(all.status, 200);
			assert.ok(tenantsOf(all.data).includes(tenantA));
			assert.ok(!tenantsOf(all.data).includes(tenantB));

			const other = await call('get', 'tenantFQDNs', { token: tokens[who], params: { tenantId: tenantB } });

			assert.ok(!tenantsOf(other.data).includes(tenantB));
			assert.strictEqual((await call('get', `tenantFQDNs/${rowB.id}`, { token: tokens[who] })).status, 404);
			assert.strictEqual((await call('get', `tenantFQDNs/${rowA.id}`, { token: tokens[who] })).status, 200);
		}
	});

	it('answers the admin UI\'s list query of a tenant admin and a super admin', async () => {
		const params = (tenantId: number) => ({ tenantId, $limit: 9999, $sort: { id: 1 } });
		const own = await call('get', 'tenantFQDNs', { token: tokens.admin, params: params(tenantA) });

		assert.strictEqual(own.status, 200);
		assert.deepStrictEqual(rowsOf(own.data).map((r) => r.fqdn), [ rowA.fqdn ]);
		assert.strictEqual(rowsOf(own.data)[0].description, 'A internal note');

		const any = await call('get', 'tenantFQDNs', { token: tokens.superAdmin, params: params(tenantB) });

		assert.strictEqual(any.status, 200);
		assert.deepStrictEqual(rowsOf(any.data).map((r) => r.fqdn), [ rowB.fqdn ]);
	});

	it('lets a super admin who belongs to a tenant add a host name to another tenant', async () => {
		const res = await call('post', 'tenantFQDNs', {
			token: tokens.superAdmin,
			data: { tenantId: tenantB, fqdn: `b2-${stamp}.example.edu`, description: 'second host of B' }
		});

		assert.strictEqual(res.status, 201);
		assert.strictEqual(Number(res.data.tenantId), tenantB);
	});
});
