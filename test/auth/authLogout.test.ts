/* eslint-disable camelcase */
// After the identity provider's logout the browser comes back to /auth/logout-close. The address
// sent as post_logout_redirect_uri has to be absolute: providers that compare it with a list
// of allowed addresses (Keycloak with exact redirect URIs) refuse a relative one.
import assert from 'assert';
import axios from 'axios';
import { app } from '../../src/app';
import { tenantCallbackUrl } from '../../src/hooks/dynamicOAuth';

const internal = { provider: undefined, query: {} };
const port = app.get('port');
const appUrl = `http://${app.get('host')}:${port}`;
const stamp = `logoutclose-${Date.now()}`;

const idp = (over: { redirect_uri?: string; end_session_endpoint?: string } = {}) => ({
	key: 'client',
	secret: 's1',
	authorize_url: 'https://idp.example/auth',
	access_url: 'https://idp.example/token',
	profile_url: 'https://idp.example/userinfo',
	end_session_endpoint: 'https://idp.example/logout',
	...over
});

describe('logout through the identity provider', () => {
	const tenants: Record<string, number> = {};

	const logout = async (tenantId: number) => {
		const res = await axios.get(`${appUrl}/auth/logout`, {
			params: { tenantId, id_token_hint: 'hint' },
			maxRedirects: 0,
			validateStatus: () => true
		});

		assert.strictEqual(res.status, 302);

		return new URL(res.headers.location);
	};

	before(async function() {
		// Four tenants, three sign-in configurations and a listen: slow on a busy machine.
		// eslint-disable-next-line no-invalid-this
		this.timeout(20000);

		const rows: Record<string, ReturnType<typeof idp>> = {
			withRedirect: idp({ redirect_uri: 'https://tenant.example.edu/mgmt/oauth/tenant/callback' }),
			withoutRedirect: idp(),
			withoutEndSession: idp({ end_session_endpoint: '' })
		};

		for (const [ name, row ] of Object.entries(rows)) {
			tenants[name] = Number((await app.service('tenants').create({ name: `${stamp}-${name}`, description: name }, internal)).id);
			await app.service('tenantOAuths').create({ tenantId: tenants[name], ...row }, internal);
		}
		tenants.withoutOAuth = Number((await app.service('tenants').create({ name: `${stamp}-withoutOAuth`, description: 'no OAuth' }, internal)).id);
		await app.listen(port);
	});

	after(async () => {
		// Removing the tenants removes their sign-in configurations.
		for (const id of Object.values(tenants)) await app.service('tenants').remove(id, internal);
		await app.teardown();
	});

	it('returns to the origin of the tenant\'s redirect_uri', async () => {
		const location = await logout(tenants.withRedirect);

		assert.strictEqual(location.origin + location.pathname, 'https://idp.example/logout');
		assert.strictEqual(location.searchParams.get('post_logout_redirect_uri'), 'https://tenant.example.edu/auth/logout-close');
		assert.strictEqual(location.searchParams.get('client_id'), 'client');
		assert.strictEqual(location.searchParams.get('id_token_hint'), 'hint');
	});

	it('without a redirect_uri, returns to the origin of the default callback, as an absolute address', async () => {
		const location = await logout(tenants.withoutRedirect);
		const expected = `${new URL(tenantCallbackUrl(app)).origin}/auth/logout-close`;

		assert.strictEqual(location.searchParams.get('post_logout_redirect_uri'), expected);
		assert.ok(/^https?:\/\//.test(expected));
	});

	// Without a provider logout the browser goes to the close page itself. It is at this server
	// already, so the relative address stays: the configured origin is not needed there.
	it('without a provider logout, or without OAuth, sends the browser to the relative close page', async () => {
		for (const tenantId of [ tenants.withoutEndSession, tenants.withoutOAuth ]) {
			const res = await axios.get(`${appUrl}/auth/logout`, { params: { tenantId }, maxRedirects: 0, validateStatus: () => true });

			assert.strictEqual(res.status, 302);
			assert.strictEqual(res.headers.location, '/auth/logout-close');
		}
	});

	it('answers 400, not 500, for a tenantId that is missing or not a positive integer', async () => {
		const cases: Array<[string, string]> = [
			[ '', 'tenantId is required' ],
			[ 'tenantId=', 'tenantId is required' ],
			[ 'tenantId=1.5', 'tenantId must be a positive integer' ],
			[ 'tenantId=abc', 'tenantId must be a positive integer' ],
			[ 'tenantId=0', 'tenantId must be a positive integer' ],
			[ 'tenantId=-1', 'tenantId must be a positive integer' ],
			[ 'tenantId=1e3', 'tenantId must be a positive integer' ],
			[ 'tenantId=99999999999999999999', 'tenantId must be a positive integer' ],
			[ 'tenantId=1&tenantId=2', 'tenantId must be a positive integer' ]
		];

		for (const [ query, message ] of cases) {
			const res = await axios.get(`${appUrl}/auth/logout?${query}`, { maxRedirects: 0, validateStatus: () => true });

			assert.deepStrictEqual([ res.status, res.data ], [ 400, message ], query);
		}
	});

	it('does not take the address from the Host header of the request', async () => {
		const res = await axios.get(`${appUrl}/auth/logout`, {
			params: { tenantId: tenants.withoutRedirect },
			headers: { Host: 'attacker.example' },
			maxRedirects: 0,
			validateStatus: () => true
		});
		const close = new URL(res.headers.location).searchParams.get('post_logout_redirect_uri') ?? '';

		assert.ok(!close.includes('attacker.example'), close);
	});
});
