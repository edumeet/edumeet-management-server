import assert from 'assert';
import http from 'http';
import type { AddressInfo } from 'net';
import axios from 'axios';
import type { HookContext } from '../../src/declarations';
import { app } from '../../src/app';
import { adminOnly } from '../../src/hooks/adminOnly';
import { isTenantAdmin, checkTenantAdminOrGroupMemberOnDelete } from '../../src/hooks/isTenantAdmin';
import filterByRoomOwnership from '../../src/hooks/filterByRoomOwnership';
import { tenantManagerManagedRoomNumberLimit } from '../../src/hooks/managerManagedRoomNumberLimit';
import { tenantUserManagedRoomNumberLimit } from '../../src/hooks/tenantUserManagedRoomNumberLimit';
import { tenantRoomLimit } from '../../src/hooks/tenantUserRoomLimit';
import { roleIdTenantCheck } from '../../src/hooks/roleIdTenantCheck';
import { tenantDefault } from '../../src/hooks/tenantDefault';
import { isInSameTenantAndTenantOwnerOrAdmin } from '../../src/hooks/isInSameTenantAndTenantOwnerOrAdmin';
import { isRoomOwnerOrAdminForMeetingAttendee } from '../../src/hooks/isRoomOwnerOrAdminForMeeting';

type Hook = (context: HookContext) => Promise<void>; // eslint-disable-line no-unused-vars

// A refusal is a Feathers error with the status it means, not a plain Error that REST and
// socket.io answer as a server fault (500) (#71). The messages stay as they were.
describe('refusals answer with their status', () => {
	const external = (params: Record<string, unknown> = {}, more: Record<string, unknown> = {}) =>
		({ app, params: { provider: 'rest', query: {}, ...params }, ...more }) as unknown as HookContext;
	const user = { id: 1, tenantId: 1, roles: [] as string[] };

	const refusals: Array<[string, Hook, HookContext, number, RegExp]> = [
		[ 'isTenantAdmin, nobody signed in', isTenantAdmin, external(), 401, /not logged in/ ],
		[ 'checkTenantAdminOrGroupMemberOnDelete, nobody signed in', checkTenantAdminOrGroupMemberOnDelete, external(), 401, /not logged in/ ],
		[ 'filterByRoomOwnership, nobody signed in', filterByRoomOwnership as unknown as Hook, external(), 401, /not authenticated/ ],
		[ 'tenantManagerManagedRoomNumberLimit, nobody signed in', tenantManagerManagedRoomNumberLimit, external(), 401, /not logged in/ ],
		[ 'tenantUserManagedRoomNumberLimit, nobody signed in', tenantUserManagedRoomNumberLimit, external(), 401, /not logged in/ ],
		[ 'tenantRoomLimit, nobody signed in', tenantRoomLimit, external(), 401, /not logged in/ ],
		[ 'roleIdTenantCheck, nobody signed in', roleIdTenantCheck, external(), 401, /not logged in/ ],
		[ 'tenantDefault, nobody signed in', tenantDefault, external(), 401, /not logged in/ ],
		[ 'adminOnly', adminOnly, external({ user }), 403, /only allowed for administrators/ ],
		[ 'isTenantAdmin, an ordinary user', isTenantAdmin, external({ user }), 403, /Not a tenant admin/ ],
		[ 'roleIdTenantCheck, no role named', roleIdTenantCheck, external({ user }, { data: {} }), 400, /Record not found/ ],
		[ 'isInSameTenantAndTenantOwnerOrAdmin, no tenant id', isInSameTenantAndTenantOwnerOrAdmin, external({ user }), 400, /No tenantId provided/ ],
		[ 'isRoomOwnerOrAdminForMeetingAttendee, a patch without id', isRoomOwnerOrAdminForMeetingAttendee, external({ user }, { method: 'patch', data: {} }), 400, /Only one row at a time/ ],
		[ 'isRoomOwnerOrAdminForMeetingAttendee, no meeting named', isRoomOwnerOrAdminForMeetingAttendee, external({ user }, { method: 'create', data: {} }), 400, /meetingId required/ ]
	];

	for (const [ name, hook, context, code, message ] of refusals) {
		it(`${name}: ${code}`, async () => {
			await assert.rejects(hook(context), (error: { type?: string, code?: number, message: string }) => {
				assert.strictEqual(error.type, 'FeathersError');
				assert.strictEqual(error.code, code);
				assert.match(error.message, message);

				return true;
			});
		});
	}

	describe('over REST, as an ordinary user of a tenant', () => {
		const marker = `refusal-${Date.now()}`;
		const internal = { provider: undefined, query: {} };
		const email = `${marker}@example.edu`;
		const password = 'Pw-for-tests-1';
		let server: http.Server;
		let base: string;
		let headers: Record<string, string>;
		let tenantId: number;
		let userId: number;
		let fqdnId: number;
		let roomId: number;
		let otherTenantId: number;
		let otherGroupId: number;

		before(async () => {
			tenantId = Number((await app.service('tenants').create({ name: marker, description: marker }, internal)).id);
			userId = Number((await app.service('users').create({ email, password, tenantId }, internal)).id);
			fqdnId = Number((await app.service('tenantFQDNs').create({ fqdn: `${marker}.example.edu`, tenantId }, internal)).id);
			roomId = Number((await app.service('rooms').create({ name: marker, description: marker, tenantId }, internal)).id);
			otherTenantId = Number((await app.service('tenants').create({ name: `${marker}-other`, description: marker }, internal)).id);
			otherGroupId = Number((await app.service('groups').create({ name: marker, tenantId: otherTenantId }, internal)).id);

			server = http.createServer(app.callback());
			await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
			base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

			const login = await axios.post(`${base}/authentication`, { strategy: 'local', email, password });

			headers = { Authorization: `Bearer ${login.data.accessToken}` };
		});

		after(async () => {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			if (otherGroupId) await app.service('groups').remove(otherGroupId, internal);
			if (otherTenantId) await app.service('tenants').remove(otherTenantId, internal);
			if (roomId) await app.service('rooms').remove(roomId, internal);
			if (fqdnId) await app.service('tenantFQDNs').remove(fqdnId, internal);
			if (userId) await app.service('users').remove(userId, internal);
			if (tenantId) await app.service('tenants').remove(tenantId, internal);
		});

		const request = (method: 'get' | 'post' | 'patch', url: string, data?: unknown) =>
			axios.request({ method, url: `${base}${url}`, data, headers, validateStatus: () => true });

		it('a change to a host name of the own tenant: 403', async () => {
			const { status, data } = await request('patch', `/tenantFQDNs/${fqdnId}`, { description: 'changed' });

			assert.strictEqual(status, 403, JSON.stringify(data));
			assert.strictEqual(data.message, 'Not a tenant admin');
		});

		it('a meeting in a room the user does not own: 403', async () => {
			const { status, data } = await request('post', '/meetings', { roomId });

			assert.strictEqual(status, 403, JSON.stringify(data));
			assert.strictEqual(data.message, 'You are not an owner of this room');
		});

		it('a meeting without a room: 400', async () => {
			const { status, data } = await request('post', '/meetings', {});

			assert.strictEqual(status, 400, JSON.stringify(data));
			assert.strictEqual(data.message, 'No room id provided');
		});

		it('a meeting the user cannot see: 404', async () => {
			const { status, data } = await request('get', '/meetings/999999999');

			assert.strictEqual(status, 404, JSON.stringify(data));
			assert.strictEqual(data.message, 'Meeting not found');
		});

		// Left as plain errors on purpose: @feathersjs/schema turns an error in a resolver into a BadRequest.
		it('the members of another tenant\'s group, refused in a query resolver: 400', async () => {
			const { status, data } = await request('get', `/groupUsers?groupId=${otherGroupId}`);

			assert.strictEqual(status, 400, JSON.stringify(data));
			assert.strictEqual(data.data?.groupId?.message, 'groupId is invalid');
		});
	});
});
