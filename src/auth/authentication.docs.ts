// API reference for signing in (authentication) and token-refresh: see docs/api/README.md. Keep
// it in step with src/authentication.ts and src/auth/; test/apidocs.test.ts fails when the
// generated reference is stale.
import { Type } from '@feathersjs/typebox';

import type { ServiceDoc } from '../apidocs/types';
import { userSchema } from '../services/users/users.schema';

const signedIn = 'Allowed, for themselves.';

export const localAuthenticationSchema = Type.Object({
	strategy: Type.Literal('local'),
	email: Type.String({ description: 'The account\'s e-mail address.' }),
	password: Type.String()
}, { $id: 'LocalAuthentication' });

export const jwtAuthenticationSchema = Type.Object({
	strategy: Type.Literal('jwt'),
	accessToken: Type.String({ description: 'A valid access token.' })
}, { $id: 'JwtAuthentication' });

export const authenticationResultSchema = Type.Object({
	accessToken: Type.String({ description: 'The access token (a JWT): send it as `Authorization: Bearer <accessToken>`.' }),
	authentication: Type.Object({
		strategy: Type.String({ description: 'The strategy that signed the user in.' }),
		accessToken: Type.Optional(Type.String({ description: 'For `jwt`: the token that was sent.' })),
		payload: Type.Object({
			sub: Type.String({ description: 'The user\'s id.' }),
			// eslint-disable-next-line camelcase
			auth_time: Type.Integer({ description: 'When the user signed in (seconds since 1970). Refreshed tokens keep it.' }),
			tenantId: Type.Union([ Type.Integer(), Type.Null() ], {
				description: 'The user\'s tenant; `null` for super admins and the room servers\' account, `0` for other users without a tenant. The room servers take the token only for rooms of this tenant.'
			}),
			iat: Type.Integer({ description: 'Issued at (seconds since 1970).' }),
			exp: Type.Integer({ description: 'Expires at (seconds since 1970).' }),
			aud: Type.String(),
			jti: Type.String()
		}, { description: 'The decoded token.' })
	}),
	user: Type.Ref(userSchema, { description: 'The signed-in user, as `GET /users/{id}` returns it.' })
}, { $id: 'AuthenticationResult' });

export const tokenRefreshResultSchema = Type.Object({
	accessToken: Type.String({ description: 'A new access token.' })
}, { $id: 'TokenRefreshResult' });

const tooManyLogins = {
	status: 429,
	when: [
		'Too many failed password logins ("Too many login attempts"): 10 in 15 minutes from one address (an IPv6 /64 counts',
		'as one), or 10 to one super admin or room server account from all addresses together. Wait 15 minutes.'
	].join(' ')
};

export const authenticationDocs: ServiceDoc = {
	path: 'authentication',
	methods: [ 'create', 'remove' ],
	title: 'Signing in',
	description: [
		'Sign in with a password, or check a token. Users of a tenant with its own identity provider sign in through it',
		'in the browser instead (`GET /oauth/tenant`). A token is valid for one day by default; `POST /token-refresh`',
		'gives a new one.'
	].join('\n'),
	schemas: {
		create: [
			{ schema: localAuthenticationSchema, for: 'accounts with a password.' },
			{ schema: jwtAuthenticationSchema, for: 'checking a token and reading its user.' }
		]
	},
	methodDocs: {
		create: {
			summary: 'Sign in',
			description: [
				'With `local`, a wrong password and an unknown address get the same answer. Failed password logins are counted',
				'(see 429).'
			].join(' '),
			anonymous: 'Allowed: this is how a token is obtained.',
			access: {
				superAdmin: signedIn,
				tenantAdmin: signedIn,
				roomOwner: signedIn,
				user: signedIn
			},
			response: { status: 201, description: 'Signed in.', schema: authenticationResultSchema },
			errors: [
				{ status: 401, when: 'Wrong e-mail address or password ("Invalid login"), an invalid or expired token, or no or an unknown `strategy` ("Invalid authentication information").' },
				tooManyLogins
			]
		},
		remove: {
			summary: 'Sign out',
			description: [
				'Send the token in the `Authorization` header. The server keeps no sessions, so this does not make the token',
				'invalid: it stays valid until it expires. Clients sign out by forgetting it. Over socket.io it also ends the',
				'connection\'s sign-in.'
			].join(' '),
			withoutId: true,
			access: {
				superAdmin: signedIn,
				tenantAdmin: signedIn,
				roomOwner: signedIn,
				user: signedIn
			},
			response: { status: 200, description: 'The token\'s authentication, as when signing in with `jwt`.', schema: authenticationResultSchema },
			errors: [ { status: 401, when: 'No valid access token.' } ]
		}
	}
};

export const tokenRefreshDocs: ServiceDoc = {
	path: 'token-refresh',
	methods: [ 'create' ],
	title: 'Token refresh',
	description: [
		'A new access token for a signed-in user, so that a client need not ask for the password again every day. The new',
		'token keeps the time of the sign-in (`auth_time`): a session ends at its maximum age, 30 days unless the server',
		'sets `authSessionMaxDays`.'
	].join('\n'),
	schemas: {},
	methodDocs: {
		create: {
			summary: 'Get a new access token',
			description: 'For users who signed in through their tenant\'s identity provider, the tenant\'s rules (`rules`) are checked again.',
			noBody: 'None; an empty object `{}` is fine.',
			access: {
				superAdmin: signedIn,
				tenantAdmin: signedIn,
				roomOwner: signedIn,
				user: signedIn
			},
			response: { status: 201, description: 'The new token.', schema: tokenRefreshResultSchema },
			errors: [
				{ status: 401, when: 'No valid access token, or the session has passed its maximum age ("Session expired, sign in again").' },
				{ status: 403, when: 'The tenant\'s rules now refuse the user ("Action not allowed by rule").' }
			]
		}
	}
};
