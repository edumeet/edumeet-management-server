import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.alterTable('defaults', (table) => {
		table.integer('attendanceDays').nullable();
		table.boolean('attendanceDaysLock');
	});

	await knex.schema.alterTable('rooms', (table) => {
		table.boolean('attendanceEnabled').notNullable().defaultTo(false);
	});

	await knex.schema.createTable('attendanceLists', (table) => {
		table.bigIncrements('id').primary();
		table.string('sessionId', 64).notNullable();
		table.bigint('roomId').unsigned().notNullable().references('id').inTable('rooms').onDelete('CASCADE');
		table.string('title').nullable();
		table.bigint('startedAt').notNullable();
		table.bigint('lastSeenAt').notNullable();
		table.bigint('endedAt').nullable();
		table.bigint('expiresAt').notNullable();
		table.unique([ 'sessionId' ], { useConstraint: true });
		table.index([ 'roomId', 'startedAt' ]);
	});

	await knex.schema.createTable('attendances', (table) => {
		table.bigIncrements('id').primary();
		table.bigint('attendanceListId').unsigned().notNullable().references('id').inTable('attendanceLists').onDelete('CASCADE');
		table.string('stayId', 64).notNullable();
		table.bigint('userId').unsigned().nullable();
		table.string('name').notNullable();
		table.string('accountName').nullable();
		table.string('email').nullable();
		table.bigint('joinedAt').notNullable();
		table.bigint('leftAt').nullable();
		table.unique([ 'attendanceListId', 'stayId' ], { useConstraint: true });
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.dropTableIfExists('attendances');
	await knex.schema.dropTableIfExists('attendanceLists');

	await knex.schema.alterTable('rooms', (table) => {
		table.dropColumn('attendanceEnabled');
	});

	await knex.schema.alterTable('defaults', (table) => {
		table.dropColumn('attendanceDays');
		table.dropColumn('attendanceDaysLock');
	});
}
