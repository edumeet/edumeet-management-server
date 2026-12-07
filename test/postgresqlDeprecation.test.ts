import assert from 'assert';
import type { Knex } from 'knex';
import { MYSQL_DEPRECATED, postgresql } from '../src/postgresql';
import { logger } from '../src/logger';
import type { Application } from '../src/declarations';

describe('database client at startup', () => {
	const warnings: string[] = [];
	const realWarn = logger.warn;

	beforeEach(() => {
		warnings.length = 0;
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(logger as any).warn = (message: string) => warnings.push(message);
	});
	afterEach(() => {
		logger.warn = realWarn;
	});

	const start = async (client: string) => {
		let db: Knex | undefined;
		const app = {
			get: () => ({ client, connection: `${client === 'pg' ? 'postgres' : 'mysql'}://user:pass@127.0.0.1:1/edumeet` }),
			set: (_key: string, value: Knex) => {
				db = value;
			}
		} as unknown as Application;

		postgresql(app);
		await db?.destroy();
	};

	it('warns that MySQL and MariaDB are deprecated', async () => {
		await start('mysql2');
		await start('mysql');
		assert.deepStrictEqual(warnings, [ MYSQL_DEPRECATED, MYSQL_DEPRECATED ]);
	});

	it('does not warn on PostgreSQL', async () => {
		await start('pg');
		assert.deepStrictEqual(warnings, []);
	});
});
