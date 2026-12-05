// Copy the management server's database from MySQL or MariaDB to a new, empty PostgreSQL
// database, for the move off MySQL and MariaDB: see docs/mysql-to-postgresql.md.
//
//   yarn db:mysql-to-postgres
//
// The source is the database in the configuration (`postgresql` with client `mysql` or
// `mysql2`); it is only read. The URL of the target is read from standard input, so its
// password does not end up in the shell history or the process list.
import path from 'path';
import readline from 'readline';
import knex from 'knex';
import type { Knex } from 'knex';
import { app } from '../app';

const MIGRATION_TABLES = [ 'knex_migrations', 'knex_migrations_lock' ];
// PostgreSQL types of the columns that MySQL and MariaDB store as JSON.
const JSON_TYPES = [ 'json', 'jsonb', 'ARRAY' ];
const BATCH = 500;

// eslint-disable-next-line no-unused-vars
type Log = (line: string) => void;

/** A value read from MySQL or MariaDB, as the PostgreSQL column of the given data type takes it. */
export const convertValue = (value: unknown, pgType: string): unknown => {
	if (value === null || value === undefined) return null;

	if (pgType === 'boolean') {
		if (typeof value === 'boolean') return value;
		if (Buffer.isBuffer(value)) return value.some((byte) => byte !== 0);
		if (typeof value === 'string') return ![ '', '0', 'false' ].includes(value.trim().toLowerCase());

		return Number(value) !== 0;
	}

	// mysql2 gives a BIGINT as a JavaScript number, which is exact only up to 2^53.
	if ([ 'bigint', 'integer', 'smallint' ].includes(pgType) && typeof value === 'number' && !Number.isSafeInteger(value))
		throw new Error(`the number ${value} cannot be copied exactly`);

	if (pgType === 'ARRAY') {
		// A list that MySQL and MariaDB store as JSON (roles, media node regions).
		const list = typeof value === 'string' ? JSON.parse(value) : value;

		if (!Array.isArray(list)) throw new Error(`expected a JSON list, found ${typeof value === 'string' ? value : JSON.stringify(value)}`);

		return list;
	}

	if (pgType === 'json' || pgType === 'jsonb') {
		// JSON is read as text from MySQL and MariaDB. node-postgres would send an array as a
		// PostgreSQL array, so a value that is no text goes as JSON text too.
		if (typeof value === 'string') {
			JSON.parse(value);

			return value;
		}

		return JSON.stringify(value);
	}

	if (Buffer.isBuffer(value) && pgType !== 'bytea') return value.toString('utf8');

	return value;
};

/** Tables in an order that inserts every referenced row before the rows that refer to it. */
export const insertOrder = (tables: string[], foreignKeys: Array<{ child: string, parent: string }>): string[] => {
	const parents = new Map(tables.map((table) => [ table, new Set<string>() ]));

	for (const { child, parent } of foreignKeys) {
		if (child !== parent && parents.has(child) && parents.has(parent)) parents.get(child)!.add(parent);
	}

	const order: string[] = [];
	const done = new Set<string>();

	while (order.length < tables.length) {
		const ready = tables.filter((table) => !done.has(table) && [ ...parents.get(table)! ].every((parent) => done.has(parent)));

		if (!ready.length) throw new Error(`Foreign keys form a cycle between: ${tables.filter((table) => !done.has(table)).join(', ')}`);
		for (const table of ready) {
			order.push(table);
			done.add(table);
		}
	}

	return order;
};

const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) && Array.isArray(result[0]) ? result[0] : (result as { rows: T[] }).rows) as T[];

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((item, i) => item === b[i]);

/** A migration run from the compiled .js file is the same migration as the .ts file. */
export const migrationName = (name: string) => name.replace(/\.(ts|js)$/, '');

const assertMysql = (source: Knex) => {
	const client = String(source.client.config.client);

	if (!/^mysql2?$/.test(client)) throw new Error(`The configured database is not MySQL or MariaDB (client ${client})`);
};

export const copyMysqlToPostgres = async (source: Knex, target: Knex, log: Log = () => undefined): Promise<Record<string, number>> => {
	assertMysql(source);

	const existing = rowsOf<{ n: string }>(await target.raw('select count(*) as n from information_schema.tables where table_schema = current_schema()'));

	if (Number(existing[0].n) > 0) throw new Error('The PostgreSQL database is not empty. Give a new, empty database.');

	log('Creating the tables in PostgreSQL (migrations)');
	await target.migrate.latest({ directory: path.resolve(__dirname, '../../migrations'), loadExtensions: [ '.ts', '.js' ] });

	const migrations = async (db: Knex) => (await db('knex_migrations').select('name'))
		.map((row: { name: string }) => migrationName(row.name))
		.sort();

	if (!sameList(await migrations(source), await migrations(target)))
		throw new Error('The MySQL/MariaDB database is not on the same migrations as this management server. Run yarn migrate on it with this version first.');

	// MySQL with lower_case_table_names (the default on Windows and macOS) gives the names in
	// lower case; each table is read under its MySQL name.
	const sourceNames = new Map(rowsOf<{ name: string }>(await source.raw('select table_name as name from information_schema.tables where table_schema = database() and table_type = \'BASE TABLE\''))
		.map((row) => row.name)
		.filter((name) => !MIGRATION_TABLES.includes(name))
		.map((name) => [ name.toLowerCase(), name ]));
	const targetTables = rowsOf<{ name: string }>(await target.raw('select table_name as name from information_schema.tables where table_schema = current_schema() and table_type = \'BASE TABLE\''))
		.map((row) => row.name)
		.filter((name) => !MIGRATION_TABLES.includes(name))
		.sort();

	if (!sameList([ ...sourceNames.keys() ].sort(), targetTables.map((name) => name.toLowerCase()).sort()))
		throw new Error(`The tables differ. MySQL/MariaDB: ${[ ...sourceNames.values() ].sort().join(', ')}; PostgreSQL: ${targetTables.join(', ')}`);

	const sourceTable = (table: string) => sourceNames.get(table.toLowerCase())!;
	const columns: Record<string, Array<{ name: string, type: string, serial: boolean }>> = {};

	for (const table of targetTables) {
		const sourceColumns = rowsOf<{ name: string }>(await source.raw(
			'select column_name as name from information_schema.columns where table_schema = database() and table_name = ?', [ sourceTable(table) ]
		)).map((column) => column.name)
			.sort();

		columns[table] = rowsOf<{ name: string, type: string, def: string | null, identity: string }>(await target.raw(
			'select column_name as name, data_type as type, column_default as def, is_identity as identity from information_schema.columns where table_schema = current_schema() and table_name = ? order by ordinal_position', [ table ]
		)).map((column) => ({ name: column.name, type: column.type, serial: String(column.def ?? '').startsWith('nextval(') || column.identity === 'YES' }));

		if (!sameList(sourceColumns, columns[table].map((column) => column.name).sort()))
			throw new Error(`The columns of ${table} differ between MySQL/MariaDB and PostgreSQL`);
	}

	const foreignKeys = rowsOf<{ child: string, parent: string }>(await target.raw(
		`select distinct c.relname as child, p.relname as parent
		from pg_constraint k
		join pg_class c on c.oid = k.conrelid
		join pg_class p on p.oid = k.confrelid
		join pg_namespace n on n.oid = c.relnamespace
		where k.contype = 'f' and n.nspname = current_schema()`
	));
	const order = insertOrder(targetTables, foreignKeys);
	const counts: Record<string, number> = {};

	await target.transaction(async (trx) => {
		// The migrations seed some rows (the first super admin, permissions); the copy replaces them.
		await trx.raw(`truncate ${targetTables.map(() => '??').join(', ')} restart identity cascade`, targetTables);

		for (const table of order) {
			// JSON is read as text: mysql2 parses JSON columns of MySQL and MariaDB (a JSON string
			// arrives without its quotes), the mysql driver does not.
			const select = columns[table].map((column) => (JSON_TYPES.includes(column.type) ? source.raw('cast(?? as char) as ??', [ column.name, column.name ]) : column.name));
			const query = source(sourceTable(table)).select(select);
			const rows: Array<Record<string, unknown>> = columns[table].some((column) => column.name === 'id') ? await query.orderBy('id') : await query;

			const convert = (row: Record<string, unknown>) => Object.fromEntries(columns[table].map((column) => {
				try {
					return [ column.name, convertValue(row[column.name], column.type) ];
				} catch (error) {
					throw new Error(`${table}.${column.name} of the row with id ${String(row.id ?? '?')}: ${(error as Error).message}`);
				}
			}));

			for (let i = 0; i < rows.length; i += BATCH) {
				await trx(table).insert(rows.slice(i, i + BATCH).map(convert));
			}

			for (const column of columns[table].filter((c) => c.serial)) {
				const [ next ] = rowsOf<{ next: string | null }>(await trx.raw(
					'select setval(pg_get_serial_sequence(?, ?), coalesce((select max(??) from ??), 0) + 1, false) as next', [ `"${table}"`, column.name, column.name, table ]
				));

				if (next?.next === null || next?.next === undefined) throw new Error(`${table}.${column.name}: no sequence to continue the ids`);
			}

			const copied = Number((await trx(table).count({ n: '*' }))[0].n);

			if (copied !== rows.length) throw new Error(`${table}: ${rows.length} rows read, ${copied} in PostgreSQL`);
			counts[table] = copied;
			log(`${table}: ${copied}`);
		}
	});

	return counts;
};

const readTargetUrl = async (): Promise<string> => {
	const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });

	if (process.stdin.isTTY) {
		// Don't echo what is typed: the URL holds the password.
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		(rl as any)._writeToOutput = () => undefined;
		process.stdout.write('URL of the new, empty PostgreSQL database (postgres://user:password@host:5432/name): ');
	}

	const line = await new Promise<string>((resolve) => {
		rl.once('line', resolve);
		rl.once('close', () => resolve(''));
	});

	rl.close();
	if (process.stdin.isTTY) process.stdout.write('\n');

	return line.trim();
};

const main = async () => {
	const source: Knex = app.get('postgresqlClient');

	assertMysql(source);

	const url = await readTargetUrl();

	if (!/^postgres(ql)?:\/\//.test(url)) throw new Error('Give the target as a postgres:// URL');

	const target = knex({ client: 'pg', connection: url });

	try {
		const counts = await copyMysqlToPostgres(source, target, (line) => process.stdout.write(`${line}\n`));
		const rows = Object.values(counts).reduce((sum, n) => sum + n, 0);

		process.stdout.write(`Done: ${Object.keys(counts).length} tables, ${rows} rows. Point the configuration at PostgreSQL now (docs/mysql-to-postgresql.md).\n`);
	} finally {
		await target.destroy();
		await source.destroy();
	}
};

if (require.main === module) {
	main().then(() => process.exit(0), (error: Error) => {
		process.stderr.write(`${error.message}\n`);
		process.exit(1);
	});
}
