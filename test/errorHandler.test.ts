import assert from 'assert';
import http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { BadRequest } from '@feathersjs/errors';
import { app } from '../src/app';

/* eslint-disable no-unused-vars */
interface FailingService {
	get(id: string): Promise<unknown>;
}

interface TestApp {
	use(path: string, service: FailingService): unknown;
	unuse(path: string): unknown;
}
/* eslint-enable no-unused-vars */

// The REST status of an error. A Feathers error answers with its own code, also one of the copy
// of @feathersjs/errors that feathers-hooks-common brings (#68).
describe('REST error status', () => {
	const path = 'rest-error-status-test';
	const marker = `rest-error-${Date.now()}`;
	const internal = { provider: undefined, query: {} };
	const testApp = app as unknown as TestApp;
	const errors: Record<string, unknown> = {
		own: new BadRequest('own copy'),
		plain: new Error('plain error'),
		odd: Object.assign(new Error('odd code'), { type: 'FeathersError', code: 999 })
	};
	let server: http.Server;
	let base: string;
	let tenantId: number;
	let userId: number;
	let fqdnId: number;

	before(async () => {
		tenantId = Number((await app.service('tenants').create({ name: marker, description: marker }, internal)).id);
		userId = Number((await app.service('users').create({ email: `${marker}@example.edu`, password: 'Pw-for-tests-1', tenantId }, internal)).id);
		await app.service('tenantAdmins').create({ tenantId, userId }, internal);
		fqdnId = Number((await app.service('tenantFQDNs').create({ fqdn: `${marker}.example.edu`, tenantId }, internal)).id);

		testApp.use(path, {
			async get(id: string) {
				throw errors[id];
			}
		});

		server = http.createServer(app.callback());
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	});

	after(async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		testApp.unuse(path);
		if (fqdnId) await app.service('tenantFQDNs').remove(fqdnId, internal);
		if (userId) await app.service('users').remove(userId, internal);
		if (tenantId) await app.service('tenants').remove(tenantId, internal);
	});

	const request = (method: 'get' | 'patch', url: string, data?: unknown, headers?: Record<string, string>) =>
		axios.request({ method, url: `${base}${url}`, data, headers, validateStatus: () => true });

	it('answers 400 when a tenant admin renames a host name, refused by preventChanges', async () => {
		const login = await axios.post(`${base}/authentication`, { strategy: 'local', email: `${marker}@example.edu`, password: 'Pw-for-tests-1' });
		const { status, data } = await request('patch', `/tenantFQDNs/${fqdnId}`, { fqdn: `${marker}-other.example.edu` }, { Authorization: `Bearer ${login.data.accessToken}` });

		assert.strictEqual(status, 400, JSON.stringify(data));
		assert.strictEqual(data.name, 'BadRequest');
		assert.match(data.message, /preventChanges/);
		assert.strictEqual((await app.service('tenantFQDNs').get(fqdnId, internal)).fqdn, `${marker}.example.edu`);
	});

	it('answers a Feathers error of the own copy with its code', async () => {
		const { status, data } = await request('get', `/${path}/own`);

		assert.strictEqual(status, 400);
		assert.deepStrictEqual(data, { name: 'BadRequest', message: 'own copy', code: 400, className: 'bad-request' });
	});

	it('answers any other error with 500 and its message, as before', async () => {
		const { status, data } = await request('get', `/${path}/plain`);

		assert.strictEqual(status, 500);
		assert.strictEqual(data.message, 'plain error');
	});

	it('answers 500 for a code that is no error status', async () => {
		const { status } = await request('get', `/${path}/odd`);

		assert.strictEqual(status, 500);
	});

	it('answers 404 for an unknown path', async () => {
		const { status, data } = await request('get', `/${marker}/nowhere`);

		assert.strictEqual(status, 404);
		assert.strictEqual(data.name, 'NotFound');
	});
});
