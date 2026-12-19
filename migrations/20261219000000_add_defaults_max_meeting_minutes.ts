import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
	await knex.schema.alterTable('defaults', (table) => {
		table.integer('maxMeetingMinutesUnmanaged').nullable();
		table.boolean('maxMeetingMinutesLock');
	});
}

export async function down(knex: Knex): Promise<void> {
	await knex.schema.alterTable('defaults', (table) => {
		table.dropColumn('maxMeetingMinutesUnmanaged');
		table.dropColumn('maxMeetingMinutesLock');
	});
}
