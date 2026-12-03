import assert from 'assert';
import { app } from '../src/app';

// A database error message reaches the client. It may name the query, never the values in it.
describe('database error messages', () => {
	const marker = `db-error-${Date.now()}`;
	let tenantId: number;

	before(async () => {
		tenantId = Number((await app.service('tenants').create({ name: marker, description: marker })).id);
	});

	const failure = (promise: Promise<unknown>) => promise.then(() => assert.fail('expected a database error'), (error) => error);

	it('a duplicate user shows no password hash', async () => {
		const user = { email: `${marker}@example.com`, password: 'db-error-password-1234', tenantId };

		await app.service('users').create(user);
		const error = await failure(app.service('users').create(user));

		assert.strictEqual(error.code, 400);
		assert.match(error.message, /^insert into /);
		assert.doesNotMatch(error.message, /\$2[aby]\$/);
	});

	it('a duplicate room shows none of its other values, also from a query outside a service', async () => {
		const room = { name: marker, description: `${marker}-description`, tenantId };

		await app.service('rooms').create(room);
		const fromService = await failure(app.service('rooms').create(room));
		const fromKnex = await failure(app.get('postgresqlClient')('rooms').insert(room));

		assert.strictEqual(fromService.code, 400);
		for (const error of [ fromService, fromKnex ]) {
			assert.match(error.message, /^insert into /);
			assert.ok(!error.message.includes(room.description), error.message);
		}
	});
});
