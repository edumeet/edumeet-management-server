// The media node regions of a tenant are the operator's: only a super admin changes them. The
// admin UI sends them with every save, so a tenant admin's save that leaves them as they are
// goes through, with the rest of the body.
import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

const internal = { provider: undefined, query: {} };
const stamp = `regions-${Date.now()}`;
// MySQL and MariaDB keep the JSON column as text: the test writes and reads it as the server does.
const mysql = [ 'mysql', 'mysql2' ].includes(app.get('postgresql')?.client ?? '');

describe('tenants: media node regions are for super admins', () => {
	const tenants: number[] = [];

	const as = (tenantId: number | null, flags: Record<string, unknown>): Params => ({
		provider: 'rest',
		authenticated: true,
		user: { id: 9003, tenantId, tenantAdmin: false, tenantOwner: false, roles: [], ...flags },
		query: {}
	}) as unknown as Params;
	const admin = (tenantId: number) => as(tenantId, { tenantAdmin: true });
	const owner = (tenantId: number) => as(tenantId, { tenantOwner: true });
	const tenantWith = async (regions?: string[] | null) => {
		const id = Number((await app.service('tenants').create({ name: `${stamp}-${tenants.length}`, description: 'before' }, internal)).id);

		if (regions !== undefined) await app.get('postgresqlClient')('tenants').where({ id })
			.update({ allowedMediaNodeRegions: mysql && regions !== null ? JSON.stringify(regions) : regions });
		tenants.push(id);

		return id;
	};
	const stored = async (id: number) => {
		const row = await app.get('postgresqlClient')('tenants').where({ id })
			.first('allowedMediaNodeRegions', 'description');

		if (mysql && typeof row.allowedMediaNodeRegions === 'string') row.allowedMediaNodeRegions = JSON.parse(row.allowedMediaNodeRegions);

		return row;
	};
	const status = async (call: Promise<unknown>) => call.then(() => 200, (error: { code?: number }) => error.code);

	after(async () => {
		await app.get('postgresqlClient')('tenants').whereIn('id', tenants)
			.delete();
	});

	it('lets a tenant admin or owner save with the regions as they are', async () => {
		const cases: Array<[ string[] | null | undefined, string[] ]> = [
			[ undefined, [] ],
			[ null, [] ],
			[ [], [] ],
			[ [ 'eu-north', 'eu-west' ], [ 'eu-north', 'eu-west' ] ],
			[ [ 'eu-north', 'eu-west' ], [ 'eu-west', 'eu-north' ] ]
		];

		for (const [ before, sent ] of cases) {
			for (const caller of [ admin, owner ]) {
				const id = await tenantWith(before);

				await app.service('tenants').patch(id, { allowedMediaNodeRegions: sent, description: 'after' }, caller(id));
				assert.strictEqual((await stored(id)).description, 'after', JSON.stringify([ before, sent ]));
			}
		}
	});

	it('lets a tenant admin save without the regions', async () => {
		const id = await tenantWith([ 'eu-north' ]);

		await app.service('tenants').patch(id, { description: 'after' }, admin(id));
		assert.deepStrictEqual(await stored(id), { allowedMediaNodeRegions: [ 'eu-north' ], description: 'after' });
	});

	it('refuses a tenant admin or owner who sets, widens, narrows or clears them, and changes nothing', async () => {
		const cases: Array<[ string[] | null, string[] ]> = [
			[ null, [ 'eu-north' ] ],
			[ [ 'eu-north' ], [ 'eu-north', 'us-east' ] ],
			[ [ 'eu-north', 'eu-west' ], [ 'eu-north' ] ],
			[ [ 'eu-north' ], [] ]
		];

		for (const [ before, sent ] of cases) {
			for (const caller of [ admin, owner ]) {
				const id = await tenantWith(before);

				await assert.rejects(
					app.service('tenants').patch(id, { allowedMediaNodeRegions: sent, description: 'after' }, caller(id)),
					(error: { code?: number, message?: string }) => error.code === 403 && /super admin/.test(String(error.message)),
					JSON.stringify([ before, sent ])
				);
				assert.deepStrictEqual(await stored(id), { allowedMediaNodeRegions: before, description: 'before' });
			}
		}
	});

	it('lets super admins, the room servers and internal calls change them', async () => {
		for (const params of [ as(null, { roles: [ 'super-admin' ] }), as(null, { roles: [ 'edumeet-server' ] }), internal as Params ]) {
			const id = await tenantWith([ 'eu-north' ]);

			assert.strictEqual(await status(app.service('tenants').patch(id, { allowedMediaNodeRegions: [ 'us-east' ] }, params)), 200);
			assert.deepStrictEqual((await stored(id)).allowedMediaNodeRegions, [ 'us-east' ]);
		}
	});
});
