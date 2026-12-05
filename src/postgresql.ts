// For more information about this file see https://dove.feathersjs.com/guides/cli/databases.html
import knex from 'knex';
import type { Knex } from 'knex';
import type { Application } from './declarations';
import { logger } from './logger';

export const MYSQL_DEPRECATED = 'MySQL and MariaDB support is deprecated and will be removed in a release in 2027. Move this installation to PostgreSQL with yarn db:mysql-to-postgres (docs/mysql-to-postgresql.md).';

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

	if (/^mysql2?$/.test(String(config?.client))) logger.warn(MYSQL_DEPRECATED);

	app.set('postgresqlClient', db);
};
