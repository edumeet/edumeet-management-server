import Router from '@koa/router';
import DOMPurify from 'isomorphic-dompurify';
import type { Application } from './declarations';

import type { TenantOAuth } from './services/tenantOAuths/tenantOAuths.schema';
import { tenantCallbackUrl } from './hooks/dynamicOAuth';

type RedirectUriSource = Pick<TenantOAuth, 'redirect_uri' | 'end_session_endpoint' | 'key'>;

function originOf(url: string | undefined): string | undefined {
	if (!url) {
		return undefined;
	}

	try {
		return new URL(url).origin;
	} catch {
		return undefined;
	}
}

// The close page on the origin of the tenant's redirect_uri; without one, relative: the browser
// is at this server already.
function closeUrlFor(row: RedirectUriSource | undefined): string {
	const origin = originOf(row?.redirect_uri);

	return origin ? `${origin}/auth/logout-close` : '/auth/logout-close';
}

// Where the identity provider sends the browser after its logout. It has to be absolute
// (RP-Initiated Logout 1.0): a provider that compares it with its list of allowed addresses
// refuses a relative one. Without a redirect_uri of its own the tenant signs in through
// <MGMT_URL>/oauth/tenant/callback, so its users come back to that origin. Never taken from
// the request, whose Host the sender chooses.
function postLogoutUrlFor(app: Application, row: RedirectUriSource | undefined): string {
	const origin = originOf(row?.redirect_uri) ?? originOf(tenantCallbackUrl(app));

	return origin ? `${origin}/auth/logout-close` : '/auth/logout-close';
}

export const authLogout = () => {
	const router = new Router();

	router.get('/auth/logout', async (ctx) => {
		const tenantIdRaw = ctx.request.query.tenantId;

		const idTokenHintRaw = ctx.request.query.id_token_hint as string | undefined;
		const idTokenHint = idTokenHintRaw
			? DOMPurify.sanitize(idTokenHintRaw)
			: undefined;

		if (tenantIdRaw === undefined || tenantIdRaw === '') {
			ctx.throw(400, 'tenantId is required');

			return;
		}

		// A tenant's id: anything else would reach the database query and fail there (500).
		const tenantId = typeof tenantIdRaw === 'string' && /^[1-9][0-9]*$/.test(tenantIdRaw) ? Number(tenantIdRaw) : NaN;

		if (!Number.isSafeInteger(tenantId)) {
			ctx.throw(400, 'tenantId must be a positive integer');

			return;
		}

		const app = ctx.app as unknown as Application;
		const tenantOAuthsService = app.service('tenantOAuths');

		const res = await tenantOAuthsService.find({
			query: {
				tenantId,
				$limit: 1
			}
		});

		const row: RedirectUriSource | undefined = Array.isArray(res)
			? res[0]
			: res.data?.[0];

		const closeUrl = closeUrlFor(row);

		const endSessionEndpoint = row?.end_session_endpoint;

		if (!endSessionEndpoint) {
			ctx.redirect(closeUrl);

			return;
		}

		const url = new URL(endSessionEndpoint);

		url.searchParams.set('post_logout_redirect_uri', postLogoutUrlFor(app, row));

		if (row?.key) {
			url.searchParams.set('client_id', row.key);
		}

		// id_token_hint is REQUIRED by spec-strict OPs whenever
		// post_logout_redirect_uri is supplied (RP-Initiated Logout 1.0 §2.1).
		if (idTokenHint) {
			url.searchParams.set('id_token_hint', idTokenHint);
		}

		ctx.redirect(url.toString());
	});

	return router.routes();
};
