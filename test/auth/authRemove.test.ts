import assert from 'assert';
import { app } from '../../src/app';

// A sign out (DELETE /authentication) without a token is a client error, not a server one.
describe('authentication remove without a token', () => {
	const external = { provider: 'rest' };
	const unauthenticated = (error: { code?: number, message?: string }) => error.code === 401 && error.message === 'Not authenticated';

	it('answers 401 for DELETE /authentication/:token', async () => {
		await assert.rejects(app.service('authentication').remove('some-token', external), unauthenticated);
	});

	it('answers 401 for DELETE /authentication', async () => {
		await assert.rejects(app.service('authentication').remove(null, external), unauthenticated);
	});

	it('still refuses a token that is not the one sent along', async () => {
		await assert.rejects(
			app.service('authentication').remove('other-token', { ...external, authentication: { strategy: 'jwt', accessToken: 'some-token' } }),
			(error: { code?: number, message?: string }) => error.code === 401 && error.message === 'Invalid access token'
		);
	});
});
