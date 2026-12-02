// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';

// Main data model schema
export const tenantOAuthSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id, assigned by the server.' }),
		tenantId: Type.Integer({ description: 'Tenant whose sign-in this configures; one configuration per tenant. For a tenant admin the server always uses their own tenant.' }),
		key: Type.String({ description: 'OAuth client id at the identity provider. Write only: never returned.' }),
		secret: Type.String({ description: 'OAuth client secret. Write only: never returned.' }),
		// eslint-disable-next-line camelcase
		authorize_url: Type.String({ description: 'Authorization endpoint of the identity provider (absolute https URL). Only a super admin may change it.' }),
		// eslint-disable-next-line camelcase
		access_url: Type.String({ description: 'Token endpoint of the identity provider (absolute https URL). Only a super admin may change it.' }),
		// eslint-disable-next-line camelcase
		profile_url: Type.String({ description: 'Userinfo endpoint of the identity provider (absolute https URL). Only a super admin may change it.' }),
		// eslint-disable-next-line camelcase
		redirect_uri: Type.Optional(Type.String({ description: 'Callback address registered at the identity provider. Unset means `<MGMT_URL>/oauth/tenant/callback`.' })),
		scope: Type.Optional(Type.String({ description: 'Scopes to request, for example "openid profile email".' })),
		// eslint-disable-next-line camelcase
		scope_delimiter: Type.Optional(Type.String({ description: 'Separator between scopes. Default is a space.' })),
		// eslint-disable-next-line camelcase
		end_session_endpoint: Type.Optional(Type.String({ description: 'Logout endpoint of the identity provider, used to end the provider session on logout. Only a super admin may change it.' })),
		// eslint-disable-next-line camelcase
		name_parameter: Type.Optional(Type.String({ description: 'Field of the provider profile used as the user\'s display name. Unset or empty falls back to name, then e-mail address.' })),
		// Use the provider's e-mail address for access and gain rules and account linking
		// even when it is not marked verified (email_verified). Only for providers whose
		// addresses come from a managed directory.
		// eslint-disable-next-line camelcase
		trust_email: Type.Optional(Type.Boolean({ description: 'Use the provider\'s e-mail address for access rules and account linking even when it is not marked verified. Only for providers whose addresses come from a managed directory.' })),
	},
	{ $id: 'TenantOAuth', additionalProperties: false }
);
export type TenantOAuth = Static<typeof tenantOAuthSchema>
export const tenantOAuthValidator = getValidator(tenantOAuthSchema, dataValidator);
export const tenantOAuthResolver = resolve<TenantOAuth, HookContext>({});

export const tenantOAuthExternalResolver = resolve<TenantOAuth, HookContext>({
	// The key should never be visible externally
	key: async () => undefined,
	// The secret should never be visible externally
	secret: async () => undefined
});

// Schema for creating new entries
export const tenantOAuthDataSchema = Type.Omit(tenantOAuthSchema, [
	'id'
], {
	$id: 'TenantOAuthData', additionalProperties: false
});
export type TenantOAuthData = Static<typeof tenantOAuthDataSchema>
export const tenantOAuthDataValidator = getValidator(tenantOAuthDataSchema, dataValidator);
export const tenantOAuthDataResolver = resolve<TenantOAuth, HookContext>({});

// Schema for updating existing entries
export const tenantOAuthPatchSchema = Type.Partial(tenantOAuthSchema, {
	$id: 'TenantOAuthPatch'
});
export type TenantOAuthPatch = Static<typeof tenantOAuthPatchSchema>
export const tenantOAuthPatchValidator = getValidator(tenantOAuthPatchSchema, dataValidator);
export const tenantOAuthPatchResolver = resolve<TenantOAuth, HookContext>({});

// Schema for allowed query properties
export const tenantOAuthQueryProperties = Type.Pick(tenantOAuthSchema, [ 'id', 'tenantId' ]);
export const tenantOAuthQuerySchema = Type.Intersect(
	[
		querySyntax(tenantOAuthQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type TenantOAuthQuery = Static<typeof tenantOAuthQuerySchema>
export const tenantOAuthQueryValidator = getValidator(tenantOAuthQuerySchema, queryValidator);
export const tenantOAuthQueryResolver = resolve<TenantOAuthQuery, HookContext>({
	tenantId: async (value, query, context) => {
		// Make sure the user is limited to their own tenant
		if (context.params.user?.tenantId)
			return context.params.user.tenantId;

		return value;
	}
});