// The copy itself needs a MySQL or MariaDB and a PostgreSQL server; it is tried end to end
// before a release (docs/mysql-to-postgresql.md). These are its conversions and its order.
import assert from 'assert';
import type { Knex } from 'knex';
import { convertValue, copyMysqlToPostgres, insertOrder, migrationName } from '../../src/scripts/mysqlToPostgres';

describe('yarn db:mysql-to-postgres', () => {
	describe('values', () => {
		it('turns the booleans of MySQL and MariaDB into true and false, and keeps null', () => {
			const cases: Array<[ unknown, unknown ]> = [
				[ 1, true ], [ 0, false ], [ '1', true ], [ '0', false ], [ true, true ], [ false, false ],
				[ Buffer.from([ 1 ]), true ], [ Buffer.from([ 0 ]), false ], [ null, null ], [ undefined, null ],
				[ 'true', true ], [ 'false', false ], [ 'FALSE', false ]
			];

			for (const [ value, expected ] of cases) assert.strictEqual(convertValue(value, 'boolean'), expected, String(value));
		});

		it('turns a JSON list into a PostgreSQL array, and refuses a value that is no list', () => {
			assert.deepStrictEqual(convertValue('["eu-north", "eu-west"]', 'ARRAY'), [ 'eu-north', 'eu-west' ]);
			assert.deepStrictEqual(convertValue('[]', 'ARRAY'), []);
			assert.deepStrictEqual(convertValue([ 'super-admin' ], 'ARRAY'), [ 'super-admin' ]);
			assert.throws(() => convertValue('"admin"', 'ARRAY'), /expected a JSON list, found "admin"/);
			assert.throws(() => convertValue('not json', 'ARRAY'));
		});

		it('gives a JSON column JSON text, also for an array, and refuses text that is not JSON', () => {
			assert.strictEqual(convertValue('["eu-north"]', 'json'), '["eu-north"]');
			assert.strictEqual(convertValue([ 'eu-north', 'eu-west' ], 'jsonb'), '["eu-north","eu-west"]');
			assert.strictEqual(convertValue({ a: 1 }, 'json'), '{"a":1}');
			assert.throws(() => convertValue('not json', 'json'));
		});

		it('refuses a whole number too large to be exact in JavaScript, keeps the largest exact one', () => {
			assert.strictEqual(convertValue(Number.MAX_SAFE_INTEGER, 'bigint'), Number.MAX_SAFE_INTEGER);
			assert.throws(() => convertValue(2 ** 60, 'bigint'), /cannot be copied exactly/);
			assert.strictEqual(convertValue('18446744073709551615', 'bigint'), '18446744073709551615');
		});

		it('leaves numbers, text and dates as they are, and reads binary text as UTF-8', () => {
			const date = new Date('2026-12-05T10:00:00Z');

			assert.strictEqual(convertValue(42, 'bigint'), 42);
			assert.strictEqual(convertValue('Zoë', 'text'), 'Zoë');
			assert.strictEqual(convertValue(date, 'timestamp with time zone'), date);
			assert.strictEqual(convertValue(Buffer.from('Zoë'), 'text'), 'Zoë');
			assert.ok(Buffer.isBuffer(convertValue(Buffer.from([ 0, 1 ]), 'bytea')));
		});
	});

	describe('order', () => {
		it('inserts a referenced table before the tables that refer to it', () => {
			const order = insertOrder([ 'roomOwners', 'rooms', 'users', 'tenants' ], [
				{ child: 'roomOwners', parent: 'rooms' },
				{ child: 'roomOwners', parent: 'users' },
				{ child: 'rooms', parent: 'tenants' },
				{ child: 'users', parent: 'tenants' },
				{ child: 'users', parent: 'users' }
			]);

			assert.ok(order.indexOf('tenants') < order.indexOf('rooms'));
			assert.ok(order.indexOf('tenants') < order.indexOf('users'));
			assert.ok(order.indexOf('rooms') < order.indexOf('roomOwners'));
			assert.ok(order.indexOf('users') < order.indexOf('roomOwners'));
			assert.strictEqual(order.length, 4);
		});

		it('names the tables of a cycle', () => {
			assert.throws(() => insertOrder([ 'a', 'b' ], [ { child: 'a', parent: 'b' }, { child: 'b', parent: 'a' } ]), /cycle between: a, b/);
		});
	});

	it('takes a migration run from the compiled file for the same migration', () => {
		assert.strictEqual(migrationName('20230118072156_initial.js'), migrationName('20230118072156_initial.ts'));
		assert.strictEqual(migrationName('20230118072156_initial.ts'), '20230118072156_initial');
		assert.notStrictEqual(migrationName('20230118072156_initial.ts'), migrationName('20250226072156_add_rules.ts'));
	});

	it('refuses a source that is not MySQL or MariaDB before touching the target', async () => {
		const touched: string[] = [];
		const target = { raw: async () => {
			touched.push('target');

			return { rows: [ { n: '0' } ] };
		} } as unknown as Knex;
		const source = { client: { config: { client: 'pg' } } } as unknown as Knex;

		await assert.rejects(copyMysqlToPostgres(source, target), /not MySQL or MariaDB/);
		assert.deepStrictEqual(touched, []);
	});

	it('refuses a PostgreSQL database that is not empty', async () => {
		const source = { client: { config: { client: 'mysql2' } } } as unknown as Knex;
		const target = { raw: async () => ({ rows: [ { n: '3' } ] }) } as unknown as Knex;

		await assert.rejects(copyMysqlToPostgres(source, target), /not empty/);
	});
});
