// API reference for signing in through a tenant's identity provider (oauth/:provider and its
// callback): see docs/api/README.md. Keep it in step with src/hooks/dynamicOAuth.ts and
// src/auth/; test/apidocs.test.ts fails when the generated reference is stale.
import { Type } from '@feathersjs/typebox';

import type { MethodDoc, ServiceDoc } from '../apidocs/types';

const anyone = 'The same as without sign-in; the token is not used.';
const forEveryone = { superAdmin: anyone, tenantAdmin: anyone, roomOwner: anyone, user: anyone };
const provider = { provider: 'Write `tenant`. The identity provider is the one of the tenant named by `tenantId`.' };
const errorPage = 'the sign-in page of this server, `/auth/callback?error=<message>`';

export const oauthStartQuerySchema = Type.Object({
	tenantId: Type.String({ pattern: '^[1-9][0-9]*$', description: 'The tenant whose identity provider signs the user in.' }),
	origin: Type.String({
		description: 'The origin of the page that started the sign-in, for example `https://rooms.example.edu`. It must use https and be a host name of the tenant (`tenantFQDNs`); the token goes to this origin only.'
	})
}, { $id: 'OAuthStartQuery' });

export const oauthCallbackQuerySchema = Type.Object({
	code: Type.Optional(Type.String({ description: 'The authorization code from the identity provider.' })),
	state: Type.Optional(Type.String({ description: 'The state sent with the start.' })),
	error: Type.Optional(Type.String({ description: 'The identity provider\'s error, instead of a code.' })),
	// eslint-disable-next-line camelcase
	error_description: Type.Optional(Type.String())
}, { $id: 'OAuthCallbackQuery' });

const refused = (summary: string, extra: Partial<MethodDoc> = {}): MethodDoc => ({
	summary,
	description: 'Not a way to sign in: every sign-in starts with `GET /oauth/tenant`.',
	anonymous: 'Refused.',
	access: forEveryone,
	response: { status: 303, description: `Always refused: redirects to ${errorPage} with "Not allowed".`, location: '`/auth/callback?error=Not%20allowed`' },
	...extra
});

export const oauthDocs: ServiceDoc = {
	path: 'oauth/:provider',
	methods: [ 'find', 'get', 'create' ],
	pathParameters: provider,
	title: 'Sign-in through an identity provider',
	description: [
		'Users of a tenant with an identity provider (`tenantOAuths`) sign in in the browser: the admin UI opens',
		'`GET /oauth/tenant?tenantId=<id>&origin=<origin>` in a window. The server sends the browser on to the identity',
		'provider, which comes back to `/oauth/tenant/callback`. From there the browser goes to the sign-in page of this',
		'server, `/auth/callback`, which hands the access token to the page at `origin` that opened the window.',
		'',
		'Every answer is a redirect (303), also the refusals: those go to `/auth/callback?error=<message>`, which shows',
		'the message.',
		'',
		'The redirects name `/auth/callback` at the root of the host, not under the API\'s `/mgmt`; edumeet-docker\'s proxy',
		'passes it to the management server (see "Sign-in and sign-out pages").'
	].join('\n'),
	schemas: { query: oauthStartQuerySchema },
	methodDocs: {
		find: {
			summary: 'Start a sign-in',
			description: [
				'Refusals, each as a redirect to `/auth/callback?error=<message>`:',
				'',
				'- "Missing tenantId", "Invalid tenantId" (not a plain decimal number);',
				'- "Missing OAuth configuration": the tenant has no complete identity provider entry;',
				'- "Sign in was started without an origin, reload the page and try again", "… from an invalid origin",',
				'  "… from a page without https", "… from a site that does not belong to this tenant".',
				'',
				'When the tenant\'s identity provider was added since the server started, the first answer redirects to the same',
				'address again, with `oauthReload=1` added; that request then goes on to the identity provider.'
			].join('\n'),
			anonymous: 'Allowed: this is how a sign-in starts.',
			access: forEveryone,
			response: {
				status: 303,
				description: 'Redirect to the identity provider. A session cookie keeps the state for the callback.',
				location: 'The identity provider\'s `authorize_url`, with `client_id`, `redirect_uri`, `scope`, `state` and `nonce`; or `/auth/callback?error=<message>`.'
			}
		},
		get: refused('Refused', { idParameter: { type: 'string', description: 'Any value.' } }),
		create: refused('Refused', { noBody: 'Not read.' })
	}
};

const callbackAnswer = {
	status: 303,
	description: [
		'Redirect to the sign-in page of this server. On success it carries a one-time `code` (valid for one minute) that',
		'the page exchanges for the access token and hands to the window at the start\'s `origin`.'
	].join(' '),
	location: '`/auth/callback?code=<code>`, or `/auth/callback?error=<message>`.'
};

const callbackDescription = [
	'Where the identity provider sends the browser back to, in the same browser session as the start. Refusals, as a',
	'redirect to `/auth/callback?error=<message>`:',
	'',
	'- "Invalid OAuth callback": neither a `code` nor an `error`, or tokens in the request (`access_token`, `id_token`,',
	'  `refresh_token`), which are never taken from the browser;',
	'- "Sign in at the identity provider failed. Ask your administrator.": the identity provider answered with an',
	'  error, or exchanging the code failed;',
	'- "Action not allowed by rule": the tenant\'s rules (`rules`) refuse the user;',
	'- the origin refusals of the start, when the origin is checked again.'
].join('\n');

const sessionMissing = { status: 401, when: 'There is no started sign-in in this browser session ("No valid oAuth response. You must initiate the oAuth flow first").' };

export const oauthCallbackDocs: ServiceDoc = {
	path: 'oauth/:provider/callback',
	methods: [ 'find', 'create' ],
	pathParameters: provider,
	title: 'Sign-in through an identity provider: callback',
	description: 'The identity provider\'s way back to this server; see "Sign-in through an identity provider". Not for other clients.',
	schemas: { query: oauthCallbackQuerySchema },
	methodDocs: {
		find: {
			summary: 'Come back from the identity provider',
			description: callbackDescription,
			anonymous: 'Allowed.',
			access: forEveryone,
			response: callbackAnswer,
			errors: [ sessionMissing ]
		},
		create: {
			summary: 'Come back from the identity provider (form post)',
			description: `For identity providers that post their answer as a form.\n\n${callbackDescription}`,
			noBody: 'The fields of `find`\'s query, in the body.',
			anonymous: 'Allowed.',
			access: forEveryone,
			response: callbackAnswer,
			errors: [ sessionMissing ]
		}
	}
};
