// A meeting carries its room. Those who manage the room get all of it, with owners and roles;
// an attendee who does not gets only its id, name and meetingsOnly, as rooms and roomUserRoles
// give them nothing. The client builds the join link from the name, and adds the meeting token
// when the room is meetings only.
import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };
const stamp = `meeting-room-${Date.now()}`;
const day = 24 * 3600 * 1000;

describe('meetings: the room of a meeting', function() {
	// The setup hashes four passwords and creates rooms, roles and a meeting; on a busy
	// machine that ran over mocha's 2 s once (MySQL). The limit covers the setup and the tests.
	// eslint-disable-next-line no-invalid-this
	this.timeout(20000);

	let tenantId: number;
	let roomId: number;
	let otherRoomId: number;
	let meetingId: number;
	const ids: Record<string, number> = {};

	const as = (who: string, flags: Record<string, unknown> = {}): Params => ({
		provider: 'rest',
		authenticated: true,
		user: { id: ids[who], tenantId, tenantAdmin: false, tenantOwner: false, roles: [], ...flags },
		query: {}
	}) as unknown as Params;
	const meetingOf = async (params: Params, query: Record<string, unknown>) => {
		const result = await app.service('meetings').find({ ...params, query: { ...query, $limit: 50 } } as never) as unknown as { data: Array<{ id: unknown, meetingToken?: string, room?: Record<string, unknown> }> };
		const meeting = result.data.find((row) => Number(row.id) === meetingId);

		assert.ok(meeting, 'the meeting is listed');

		return meeting;
	};
	const roomOf = async (params: Params, query: Record<string, unknown>) => (await meetingOf(params, query)).room as Record<string, unknown>;
	const isFull = (room: Record<string, unknown>) => Array.isArray(room.owners) && Array.isArray(room.userRoles) && Array.isArray(room.groupRoles);

	before(async () => {
		tenantId = Number((await app.service('tenants').create({ name: stamp, description: '' }, internal)).id);
		for (const who of [ 'owner', 'attendee', 'ownerElsewhere', 'admin' ]) {
			ids[who] = Number((await app.service('users').create({ email: `${stamp}-${who}@example.edu`, password: 'Pw-for-meeting-room-1', tenantId } as never, internal)).id);
		}
		roomId = Number((await app.service('rooms').create({ name: `${stamp}-room`, tenantId, meetingsOnly: true } as never, internal)).id);
		otherRoomId = Number((await app.service('rooms').create({ name: `${stamp}-other`, tenantId } as never, internal)).id);
		await app.service('roomOwners').create({ roomId, userId: ids.owner } as never, internal);
		await app.service('roomOwners').create({ roomId: otherRoomId, userId: ids.ownerElsewhere } as never, internal);
		const role = Number((await app.service('roles').create({ name: `${stamp}-role`, tenantId } as never, internal)).id);

		await app.service('roomUserRoles').create({ roomId, userId: ids.ownerElsewhere, roleId: role } as never, internal);
		meetingId = Number((await app.service('meetings').create({
			roomId, title: stamp, startsAt: Date.now() + day, endsAt: Date.now() + day + 3600000, timezone: 'UTC', locale: 'en'
		} as never, { provider: undefined, user: { id: ids.owner, tenantId } } as never)).id);
		for (const who of [ 'attendee', 'ownerElsewhere' ]) {
			await app.service('meetingAttendees').create({ meetingId, userId: ids[who], email: `${stamp}-${who}@example.edu` } as never, internal);
		}
	});

	after(async () => {
		const knex = app.get('postgresqlClient');

		await knex('rooms').whereIn('id', [ roomId, otherRoomId ])
			.delete();
		await knex('users').where('email', 'like', `${stamp}-%`)
			.delete();
		await knex('tenants').where({ id: tenantId })
			.delete();
	});

	it('gives an attendee who does not manage the room only its id, name and meetingsOnly', async () => {
		for (const who of [ 'attendee', 'ownerElsewhere' ]) {
			const meeting = await meetingOf(as(who), { upcomingForMe: true });
			const room = meeting.room as Record<string, unknown>;

			assert.deepStrictEqual(Object.keys(room).sort(), [ 'id', 'meetingsOnly', 'name' ], who);
			assert.strictEqual(room.name, `${stamp}-room`, who);
			// What the client's join link needs for a meetings-only room; MySQL returns the flag as 1.
			assert.strictEqual(Boolean(room.meetingsOnly), true, who);
			assert.ok(meeting.meetingToken, who);
		}
	});

	it('gives the whole room to its owners, the tenant\'s admins and owners, super admins and internal calls', async () => {
		assert.ok(isFull(await roomOf(as('owner'), { roomId })), 'room owner');
		assert.ok(isFull(await roomOf(as('admin', { tenantAdmin: true }), { roomId })), 'tenant admin');
		assert.ok(isFull(await roomOf(as('admin', { tenantOwner: true }), { roomId })), 'tenant owner');
		assert.ok(isFull(await roomOf({ ...as('admin', { roles: [ 'super-admin' ] }), user: { id: ids.admin, roles: [ 'super-admin' ] } } as unknown as Params, { roomId })), 'super admin');
		assert.ok(isFull(await roomOf({ ...as('admin', { roles: [ 'edumeet-server' ] }), user: { id: ids.admin, roles: [ 'edumeet-server' ] } } as unknown as Params, { roomId })), 'room servers');
		assert.ok(isFull(await roomOf(internal as Params, { roomId })), 'internal');
	});
});
