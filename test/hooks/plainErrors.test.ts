import assert from 'assert';
import http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import { NotFound } from '@feathersjs/errors';
import { app } from '../../src/app';
import { logger } from '../../src/logger';

/* eslint-disable no-unused-vars */
interface FailingService {
	find(params?: { provider?: string }): Promise<unknown>;
	get(id: string, params?: { provider?: string }): Promise<unknown>;
}

interface TestApp {
	use(path: string, service: FailingService): unknown;
	unuse(path: string): unknown;
	service(path: string): FailingService;
}
/* eslint-enable no-unused-vars */

// A service that fails the ways a real one can: a query the database refuses, a Feathers error
// (also of the copy of @feathersjs/errors that feathers-hooks-common brings), and an error
// with a toJSON of its own.
describe('errors that leave a service', () => {
	const path = 'plain-errors-test';
	const marker = `plain-errors-${Date.now()}`;
	const testApp = app as unknown as TestApp;
	const notFound = new NotFound('nothing here');
	// eslint-disable-next-line @typescript-eslint/no-require-imports
	const otherCopy = require(require.resolve('@feathersjs/errors', { paths: [ require.resolve('feathers-hooks-common') ] }));
	const forbidden = new otherCopy.Forbidden('not yours');
	const ownJson = Object.assign(new Error('own json'), { toJSON: () => ({ message: 'own json' }) });
	const client = { provider: 'socketio' };
	let fromDatabase: Error;
	let tenantId: string | number;

	const failure = (promise: Promise<unknown>) => promise.then(() => assert.fail('expected an error'), (error) => error);

	before(async () => {
		const tenant = await app.service('tenants').create({ name: marker, description: marker });

		tenantId = tenant.id;

		testApp.use(path, {
			async find() {
				try {
					return await app.get('postgresqlClient')('tenants').insert({ id: tenant.id, name: marker, description: marker });
				} catch (error) {
					fromDatabase = error as Error;

					throw error;
				}
			},
			async get(id: string) {
				throw ({ own: ownJson, other: forbidden } as Record<string, unknown>)[id] ?? notFound;
			}
		});
	});

	after(async () => {
		testApp.unuse(path);
		await app.service('tenants').remove(tenantId, { provider: undefined, query: {} });
	});

	it('gives a client a database driver error as a general error with the message only', async () => {
		const error = await failure(testApp.service(path).find(client));

		assert.deepStrictEqual(error.toJSON(), { name: 'GeneralError', message: fromDatabase.message, code: 500, className: 'general-error' });
	});

	it('answers over REST with status 500 and the message, as before', async () => {
		const server = http.createServer(app.callback());

		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		try {
			const { port } = server.address() as AddressInfo;
			const { status, data } = await axios.get(`http://127.0.0.1:${port}/${path}`, { validateStatus: () => true });

			assert.strictEqual(status, 500);
			assert.deepStrictEqual(data, { name: 'GeneralError', message: fromDatabase.message, code: 500, className: 'general-error' });
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	it('leaves a Feathers error as it is, of either copy', async () => {
		assert.strictEqual(await failure(testApp.service(path).get('feathers', client)), notFound);
		assert.strictEqual(await failure(testApp.service(path).get('other', client)), forbidden);
	});

	it('gives a client also an error with a toJSON of its own as a general error', async () => {
		const error = await failure(testApp.service(path).get('own', client));

		assert.deepStrictEqual(error.toJSON(), { name: 'GeneralError', message: 'own json', code: 500, className: 'general-error' });
	});

	it('gives a caller inside the server the original error', async () => {
		assert.strictEqual(await failure(testApp.service(path).find()), fromDatabase);
	});

	it('logs the original error', async () => {
		const logged: unknown[] = [];
		const error = logger.error;

		logger.error = ((...args: unknown[]) => {
			logged.push(args[0]);

			return logger;
		}) as typeof logger.error;
		try {
			await failure(testApp.service(path).find(client));
		} finally {
			logger.error = error;
		}

		assert.ok(logged.includes(fromDatabase.stack));
	});
});
