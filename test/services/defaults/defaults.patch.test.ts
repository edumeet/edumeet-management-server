import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };

// What a patch of a tenant's defaults refuses or leaves alone, through the real service on
// whichever database the suite runs against. Before, these answered 500 with the SQL statement
// or moved the entry to another tenant.
describe('defaults patch', () => {
	const stamp = Date.now();
	let tenantId: number;
	let otherTenantId: number;
	let freeTenantId: number;
	let defaultsId: number | string;
	let otherDefaultsId: number | string;

	const as = (user: Record<string, unknown>): Params => ({ provider: 'rest', authenticated: true, user: user as never, query: {} });
	const superAdmin = as({ id: 913, tenantId: null, roles: [ 'super-admin' ] });
	const tenantAdmin = () => as({ id: 912, tenantId, tenantAdmin: true, roles: [] as string[] });
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const patch = (data: Record<string, unknown>, params: Params) => app.service('defaults').patch(defaultsId, data as any, params) as unknown as Promise<Record<string, unknown>>;
	const stored = async () => app.service('defaults').get(defaultsId, internal) as unknown as Record<string, unknown>;

	before(async () => {
		tenantId = Number((await app.service('tenants').create({ name: `dpatch-${stamp}`, description: 'x' }, internal)).id);
		otherTenantId = Number((await app.service('tenants').create({ name: `dpatch-other-${stamp}`, description: 'x' }, internal)).id);
		freeTenantId = Number((await app.service('tenants').create({ name: `dpatch-free-${stamp}`, description: 'x' }, internal)).id);
		defaultsId = (await app.service('defaults').create({ tenantId }, internal)).id;
		otherDefaultsId = (await app.service('defaults').create({ tenantId: otherTenantId }, internal)).id;
	});

	after(async () => {
		await app.service('defaults').remove(defaultsId, internal);
		await app.service('defaults').remove(otherDefaultsId, internal);
		for (const id of [ tenantId, otherTenantId, freeTenantId ]) await app.service('tenants').remove(id, internal);
	});

	it('refuses id and defaultRole as not part of the schema', async () => {
		for (const params of [ superAdmin, tenantAdmin() ]) {
			for (const data of [
				{ id: Number(defaultsId) },
				{ id: Number(otherDefaultsId), tracker: 'wss://t.example' },
				{ defaultRole: { id: 1, name: 'x', permissions: [], tenantId } },
				{ notAField: true },
			]) {
				await assert.rejects(patch(data, params), (e: { code?: number }) => e.code === 400, JSON.stringify(data));
			}
		}
	});

	it('takes the entry\'s own tenantId, as the admin UI sends it back', async () => {
		for (const params of [ superAdmin, tenantAdmin() ]) {
			const result = await patch({ tenantId, maxFileSize: 7 }, params);

			assert.strictEqual(Number(result.tenantId), tenantId);
			assert.strictEqual(Number(result.maxFileSize), 7);

			const alone = await patch({ tenantId: String(tenantId) }, params);

			assert.strictEqual(Number(alone.tenantId), tenantId);
		}
	});

	it('does not move the entry to another tenant', async () => {
		for (const params of [ superAdmin, tenantAdmin() ]) {
			for (const target of [ otherTenantId, freeTenantId ]) {
				await assert.rejects(patch({ tenantId: target, tracker: 'wss://moved.example' }, params), /cannot be moved to another tenant/);
			}
		}

		const entry = await stored();

		assert.strictEqual(Number(entry.tenantId), tenantId);
		assert.notStrictEqual(entry.tracker, 'wss://moved.example');
	});

	it('returns the entry unchanged when nothing is left for a tenant admin to change', async () => {
		await patch({ numberLimit: 5 }, superAdmin);

		const result = await patch({ numberLimit: 50 }, tenantAdmin());

		assert.strictEqual(Number(result.id), Number(defaultsId));
		assert.strictEqual(Number(result.numberLimit), 5);
		assert.strictEqual(Number((await stored()).numberLimit), 5);
	});

	it('lets a tenant admin set managerManagedRoomNumberLimit only while it is not set', async () => {
		await patch({ managerManagedRoomNumberLimit: 4 }, tenantAdmin());
		assert.strictEqual(Number((await stored()).managerManagedRoomNumberLimit), 4);

		await patch({ managerManagedRoomNumberLimit: 9 }, tenantAdmin());
		assert.strictEqual(Number((await stored()).managerManagedRoomNumberLimit), 4);

		await patch({ managerManagedRoomNumberLimit: 0 }, superAdmin);
		await patch({ managerManagedRoomNumberLimit: 9 }, tenantAdmin());
		assert.strictEqual(Number((await stored()).managerManagedRoomNumberLimit), 0);
	});

	it('stores the meeting time limit of ad-hoc rooms, 0 and null included, and refuses what is not a minute count', async () => {
		const limit = async () => (await stored()).maxMeetingMinutesUnmanaged ?? null;

		await patch({ maxMeetingMinutesUnmanaged: 40 }, tenantAdmin());
		assert.strictEqual(Number(await limit()), 40);

		await patch({ maxMeetingMinutesUnmanaged: 1440 }, tenantAdmin());
		assert.strictEqual(Number(await limit()), 1440);

		await patch({ maxMeetingMinutesUnmanaged: 0 }, tenantAdmin());
		assert.strictEqual(Number(await limit()), 0);

		for (const bad of [ -1, 1.5, '30', 1441, true ]) {
			await assert.rejects(patch({ maxMeetingMinutesUnmanaged: bad }, superAdmin), (e: { code?: number }) => e.code === 400, String(bad));
		}
		assert.strictEqual(Number(await limit()), 0);

		await patch({ maxMeetingMinutesUnmanaged: null }, tenantAdmin());
		assert.strictEqual(await limit(), null);
	});

	it('keeps a locked meeting time limit when a tenant admin changes or clears it', async () => {
		await patch({ maxMeetingMinutesUnmanaged: 30, maxMeetingMinutesLock: true }, superAdmin);

		for (const value of [ 0, 600, null ]) await patch({ maxMeetingMinutesUnmanaged: value, maxMeetingMinutesLock: false }, tenantAdmin());

		const entry = await stored();

		assert.strictEqual(Number(entry.maxMeetingMinutesUnmanaged), 30);
		assert.ok(entry.maxMeetingMinutesLock);

		await patch({ maxMeetingMinutesUnmanaged: null, maxMeetingMinutesLock: false }, superAdmin);
		await patch({ maxMeetingMinutesUnmanaged: 15 }, tenantAdmin());
		assert.strictEqual(Number((await stored()).maxMeetingMinutesUnmanaged), 15);
	});
});
