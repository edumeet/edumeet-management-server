// A room owner, organizer or attendee who is no tenant admin gets a meeting by its id, and an
// id filter finds it; others do not. The ids come as strings, as over REST. And an organizer
// without a name is still added to the meeting's attendees.
import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };
const stamp = `meeting-by-id-${Date.now()}`;
const day = 24 * 3600 * 1000;

describe('meetings: by id, for those who may see them', () => {
	let tenantId: number;
	let meetingId: number;
	let otherMeetingId: number;
	const ids: Record<string, number> = {};

	const as = (who: string, query: Record<string, unknown> = {}): Params => ({
		provider: 'rest',
		authenticated: true,
		user: { id: ids[who], tenantId, tenantAdmin: false, tenantOwner: false, roles: [] },
		query
	}) as unknown as Params;
	const status = async (call: Promise<unknown>) => call.then(() => 200, (error: { code?: number }) => error.code);
	const found = async (who: string, query: Record<string, unknown>) => {
		const result = await app.service('meetings').find(as(who, query) as never) as unknown as { data: Array<{ id: unknown }> };

		return result.data.map((row) => Number(row.id)).sort();
	};
	const meeting = async (roomId: number, organizer: number) => Number((await app.service('meetings').create({
		roomId, title: stamp, startsAt: Date.now() + day, endsAt: Date.now() + day + 3600000, timezone: 'UTC', locale: 'en'
	} as never, { provider: undefined, user: { id: organizer, tenantId } } as never)).id);

	before(async () => {
		tenantId = Number((await app.service('tenants').create({ name: stamp, description: '' }, internal)).id);
		// No names: the organizer is added as attendee all the same.
		for (const who of [ 'owner', 'attendee', 'stranger' ]) {
			ids[who] = Number((await app.service('users').create({ email: `${stamp}-${who}@example.edu`, password: 'Pw-for-meeting-id-1', tenantId } as never, internal)).id);
		}
		const roomId = Number((await app.service('rooms').create({ name: `${stamp}-room`, tenantId } as never, internal)).id);
		const otherRoomId = Number((await app.service('rooms').create({ name: `${stamp}-other`, tenantId } as never, internal)).id);

		await app.service('roomOwners').create({ roomId, userId: ids.owner } as never, internal);
		meetingId = await meeting(roomId, ids.owner);
		otherMeetingId = await meeting(otherRoomId, ids.stranger);
		await app.service('meetingAttendees').create({ meetingId, userId: ids.attendee, email: `${stamp}-attendee@example.edu` } as never, internal);
	});

	after(async () => {
		const knex = app.get('postgresqlClient');

		await knex('rooms').where('name', 'like', `${stamp}-%`)
			.delete();
		await knex('users').where('email', 'like', `${stamp}-%`)
			.delete();
		await knex('tenants').where({ id: tenantId })
			.delete();
	});

	it('gets the meeting for its room owner and organizer, and for an attendee', async () => {
		for (const who of [ 'owner', 'attendee' ]) {
			assert.strictEqual(await status(app.service('meetings').get(String(meetingId) as never, as(who))), 200, who);
		}
	});

	it('finds the meeting by an id filter, and no other', async () => {
		for (const who of [ 'owner', 'attendee' ]) {
			assert.deepStrictEqual(await found(who, { id: String(meetingId) }), [ meetingId ], who);
			assert.deepStrictEqual(await found(who, { id: { $in: [ String(meetingId), String(otherMeetingId) ] } }), [ meetingId ], who);
		}
	});

	it('still gives others nothing', async () => {
		assert.strictEqual(await status(app.service('meetings').get(String(meetingId) as never, as('stranger'))), 404);
		assert.deepStrictEqual(await found('stranger', { id: { $in: [ String(meetingId) ] } }), []);
		assert.deepStrictEqual(await found('attendee', { id: String(otherMeetingId) }), []);
	});

	it('adds an organizer without a name to the attendees, as accepted', async () => {
		const rows = await app.get('postgresqlClient')('meetingAttendees').where({ meetingId, userId: ids.owner })
			.select('partstat');

		assert.deepStrictEqual(rows.map((row: { partstat: string }) => row.partstat), [ 'ACCEPTED' ]);
	});
});
