import assert from 'assert';
import type { Params } from '@feathersjs/feathers';
import { app } from '../../../src/app';

// The test logs in to the mail servers of a tenant with its stored passwords and reports
// their answers, so a tenant admin may only run it for their own tenant.
describe('invitation settings test', () => {
	const tenantAdmin = (tenantId: number): Params => ({
		provider: 'rest',
		authenticated: true,
		user: { id: 9001, tenantId, tenantAdmin: true, tenantOwner: false, roles: [] as string[] },
	}) as unknown as Params;

	it('refuses another tenant before anything is loaded or connected', async () => {
		await assert.rejects(
			app.service('invite-tests').create({ tenantId: 424242 }, tenantAdmin(1)),
			/your own tenant/
		);
	});

	// Both are checked before anything is connected.
	describe('a tenant without settings, a server without a key', () => {
		const stamp = `invite-test-${Date.now()}`;
		const internal = { provider: undefined, query: {} };
		let withoutSettings: number;
		let withSettings: number;
		let hadInvites: unknown;

		before(async () => {
			hadInvites = app.get('invites');
			withoutSettings = Number((await app.service('tenants').create({ name: `${stamp}-none`, description: '' }, internal)).id);
			withSettings = Number((await app.service('tenants').create({ name: `${stamp}-some`, description: '' }, internal)).id);
			await app.service('tenantInviteConfigs').create({
				tenantId: withSettings, enabled: false, organizerAddress: 'invitation@example.com', smtpHost: 'smtp.example.com', smtpPort: 465, smtpSecure: true, smtpUser: 'invitation@example.com', smtpPass: ''
			} as never, internal);
		});

		after(async () => {
			app.set('invites', hadInvites as never);
			await app.get('postgresqlClient')('tenants').whereIn('id', [ withoutSettings, withSettings ])
				.delete();
		});

		it('answers 404 for a tenant without invitation settings', async () => {
			await assert.rejects(
				app.service('invite-tests').create({}, tenantAdmin(withoutSettings)),
				(error: { code?: number, message?: string }) => error.code === 404 && /No invitation settings/.test(String(error.message))
			);
		});

		it('answers 400 when the server has no encryption key', async () => {
			app.set('invites', { ...(hadInvites as object), encryptionKey: '' } as never);
			await assert.rejects(
				app.service('invite-tests').create({}, tenantAdmin(withSettings)),
				(error: { code?: number, message?: string }) => error.code === 400 && /encryptionKey is not configured/.test(String(error.message))
			);
		});
	});
});
