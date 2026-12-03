// For more information about this file see https://dove.feathersjs.com/guides/cli/databases.html
import knex from 'knex';
import type { Knex } from 'knex';
import type { Application } from './declarations';

declare module './declarations' {
	interface Configuration {
		postgresqlClient: Knex
	}
}

export const postgresql = (app: Application) => {
	const config = app.get('postgresql');
	// Error messages reach the client and carry the query: with the placeholders, not with the
	// values filled in (on MySQL/MariaDB knex would put e.g. a password hash there).
	const db = knex({ ...config!, compileSqlOnError: false });

	app.set('postgresqlClient', db);
};
