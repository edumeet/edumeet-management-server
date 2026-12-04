// A signed-in user who belongs to no tenant (and is no super admin) reads no invitation
// settings, and gets 404, not 403, for the meetings of tenants. Users of a tenant and super
// admins without a tenant keep what they had.
import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };
const stamp = `inv-notenant-${Date.now()}`;
const day = 24 * 3600 * 1000;

const caller = (tenantId: number | null, roles: string[] = [], id = 9002): Params => ({
	provider: 'rest',
	authenticated: true,
	user: { id, tenantId, tenantAdmin: false, tenantOwner: false, roles },
	query: {}
}) as unknown as Params;

describe('a user without a tenant: invitation settings and meetings of tenants', () => {
	const tenants: number[] = [];
	const configs: number[] = [];
	let meetingId: number;
	let loner: number;
	let lonerMeetingId: number;
	let hadKey: unknown;

	const ids = (result: unknown) => ((Array.isArray(result) ? result : (result as { data: Array<{ id: unknown }> }).data) as Array<{ id: unknown }>)
		.map((row) => Number(row.id))
		.sort();
	const status = async (call: Promise<unknown>) => call.then(() => 200, (error: { code?: number }) => error.code);

	before(async function() {
		// Two users with password hashes, tenants, rooms and meetings: slow on a busy machine.
		// eslint-disable-next-line no-invalid-this
		this.timeout(20000);

		hadKey = app.get('invites');
		app.set('invites', { ...(hadKey as object), encryptionKey: 'a'.repeat(64) } as never);

		for (const name of [ 'A', 'B' ]) {
			const tenantId = Number((await app.service('tenants').create({ name: `${stamp}-${name}`, description: '' }, internal)).id);

			tenants.push(tenantId);
			configs.push(Number((await app.service('tenantInviteConfigs').create({
				tenantId, enabled: false, organizerAddress: 'invitation@example.com', smtpHost: 'smtp.example.com', smtpPort: 465, smtpSecure: true, smtpUser: 'invitation@example.com', smtpPass: ''
			} as never, internal)).id));
		}
		const roomId = Number((await app.service('rooms').create({ name: `${stamp}-room`, tenantId: tenants[0] } as never, internal)).id);
		const organizer = Number((await app.service('users').create({ email: `${stamp}@example.edu`, password: 'Pw-for-no-tenant-1', tenantId: tenants[0] } as never, internal)).id);

		meetingId = Number((await app.service('meetings').create({
			roomId, title: stamp, startsAt: Date.now() + day, endsAt: Date.now() + day + 3600000, timezone: 'UTC', locale: 'en'
		} as never, { provider: undefined, user: { id: organizer, tenantId: tenants[0] } } as never)).id);

		// A room without a tenant, owned by a user without a tenant: still theirs.
		loner = Number((await app.service('users').create({ email: `${stamp}-loner@example.edu`, password: 'Pw-for-no-tenant-1' } as never, internal)).id);
		const lonerRoom = Number((await app.service('rooms').create({ name: `${stamp}-loner-room` } as never, internal)).id);

		await app.service('roomOwners').create({ roomId: lonerRoom, userId: loner } as never, internal);
		lonerMeetingId = Number((await app.service('meetings').create({
			roomId: lonerRoom, title: stamp, startsAt: Date.now() + day, endsAt: Date.now() + day + 3600000, timezone: 'UTC', locale: 'en'
		} as never, { provider: undefined, user: { id: loner, tenantId: null } } as never)).id);
	});

	after(async () => {
		const knex = app.get('postgresqlClient');

		await knex('rooms').where('name', 'like', `${stamp}-%room`)
			.delete();
		await knex('users').where('email', 'like', `${stamp}%@example.edu`)
			.delete();
		await knex('tenants').whereIn('id', tenants)
			.delete();
		app.set('invites', hadKey as never);
	});

	it('reads no invitation settings', async () => {
		const service = app.service('tenantInviteConfigs');

		assert.deepStrictEqual(ids(await service.find(caller(null))), []);
		assert.deepStrictEqual(ids(await service.find({ ...caller(null), query: { tenantId: tenants[1] } })), []);
		assert.strictEqual(await status(service.get(configs[0], caller(null))), 404);
	});

	it('leaves users of a tenant and super admins without a tenant as they were', async () => {
		const service = app.service('tenantInviteConfigs');
		const both = { id: { $in: configs } };

		assert.deepStrictEqual(ids(await service.find({ ...caller(tenants[0]), query: both })), [ configs[0] ]);
		assert.deepStrictEqual(ids(await service.find({ ...caller(null, [ 'super-admin' ]), query: both })), [ ...configs ].sort());
		assert.deepStrictEqual(ids(await service.find({ ...caller(null, [ 'edumeet-server' ]), query: both })), [ ...configs ].sort());
	});

	it('gets 404 for the meeting of a tenant, as a user of another tenant does', async () => {
		assert.strictEqual(await status(app.service('meetings').patch(meetingId, { title: 'x' } as never, caller(null))), 404);
		assert.strictEqual(await status(app.service('meetingAttendees').find({ ...caller(null), query: { meetingId } })), 404);
		assert.strictEqual(await status(app.service('meetings').patch(meetingId, { title: 'x' } as never, caller(tenants[1]))), 404);
	});

	it('keeps the meetings of a room without a tenant for its owner without a tenant', async () => {
		assert.strictEqual(await status(app.service('meetings').patch(lonerMeetingId, { title: 'y' } as never, caller(null, [], loner))), 200);
		assert.strictEqual(await status(app.service('meetingAttendees').find({ ...caller(null, [], loner), query: { meetingId: lonerMeetingId } })), 200);
	});
});
