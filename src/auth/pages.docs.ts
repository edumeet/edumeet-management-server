// API reference for the plain pages the browser opens during sign-in and sign-out
// (src/authCallback.ts, src/authLogoutClose.ts): see docs/api/README.md.
// Keep it in step with those files; test/apidocs.test.ts fails when the reference is stale.
import { Type } from '@feathersjs/typebox';

import type { RouteDoc, RouteGroup } from '../apidocs/types';

const callbackQuerySchema = Type.Object({
	code: Type.Optional(Type.String({ description: 'The one-time code from the redirect of `/oauth/tenant/callback`.' })),
	error: Type.Optional(Type.String({ description: 'A message to show instead, from a refused sign-in. When both are given, `error` wins.' }))
}, { additionalProperties: false });

const callbackPage: RouteDoc = {
	path: '/auth/callback',
	summary: 'Sign-in page: hand over the access token',
	description: [
		'The page a sign-in through an identity provider ends on (see "Sign-in through an identity provider"). The',
		'browser opens it in the sign-in window; it is not for other clients. Every answer has `Cache-Control: no-store`.',
		'',
		'- With a valid `code`: the page posts the message `{ type: \'edumeet-login\', data: <accessToken>, idToken: <ID',
		'  token, or \'\'> }` to the window that opened it, for the start\'s `origin` only, and closes. A code works once.',
		'- With `error`: the page shows the message as text, followed by "!".'
	].join('\n'),
	query: callbackQuerySchema,
	anonymous: 'Anyone may open it; what it does depends on the query.',
	responses: [
		{ status: 200, type: 'text/html', description: 'With a valid `code`: the page that posts the token and closes. With `error`: the page with the message.' },
		{ status: 400, type: 'text/html', description: 'Without `code`, or with a code that is unknown, used or expired: "This sign in link has expired. Close this tab and sign in again."' }
	]
};

const logoutClosePage: RouteDoc = {
	path: '/auth/logout-close',
	summary: 'Sign-out page: close the window',
	description: 'Where a sign-out ends. The page closes its window; when the browser does not allow that, it shows "You are logged out. You can close this tab." after two seconds.',
	anonymous: 'Anyone may open it.',
	responses: [ { status: 200, type: 'text/html', description: 'The page.' } ]
};

export const pageRoutes: RouteGroup = {
	title: 'Sign-in and sign-out pages',
	description: [
		'Plain pages that the browser opens during sign-in and sign-out, not services: they take no access token and',
		'answer with HTML or a redirect.',
		'',
		'The server\'s redirects name them at the root of the host (`/auth/…`), where edumeet-docker\'s proxy passes them to',
		'the management server; like every path of the server they are also reachable under the API\'s `/mgmt`.'
	].join('\n'),
	after: 'Sign-in through an identity provider: callback',
	routes: [ callbackPage, logoutClosePage ]
};
