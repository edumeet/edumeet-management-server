// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';

// Main data model schema
export const tenantFqdnSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the entry, assigned by the server.' }),
		fqdn: Type.String({ description: 'Host name, as the browser sends it, without a trailing dot (`meet.example.edu`). Unique across all tenants.' }),
		description: Type.Optional(Type.String({ description: 'Free-text description.' })),
		tenantId: Type.Integer({ description: 'The tenant that visitors of this host name get.' }),
	},
	{ $id: 'TenantFqdn', additionalProperties: false }
);
export type TenantFqdn = Static<typeof tenantFqdnSchema>
export const tenantFqdnResolver = resolve<TenantFqdn, HookContext>({});

export const tenantFqdnExternalResolver = resolve<TenantFqdn, HookContext>({});

// Schema for creating new entries
export const tenantFqdnDataSchema = Type.Pick(tenantFqdnSchema, [ 'fqdn', 'description', 'tenantId' ], {
	$id: 'TenantFqdnData'
});
export type TenantFqdnData = Static<typeof tenantFqdnDataSchema>
export const tenantFqdnDataValidator = getValidator(tenantFqdnDataSchema, dataValidator);
// Only a super admin creates host names (see the create hook), so the body's tenant is taken
// as sent; tenant admins cannot get here.
export const tenantFqdnDataResolver = resolve<TenantFqdn, HookContext>({});

// Schema for updating existing entries
export const tenantFqdnPatchSchema = Type.Partial(tenantFqdnDataSchema, {
	$id: 'TenantFqdnPatch'
});
export type TenantFqdnPatch = Static<typeof tenantFqdnPatchSchema>
export const tenantFqdnPatchValidator = getValidator(tenantFqdnPatchSchema, dataValidator);
export const tenantFqdnPatchResolver = resolve<TenantFqdn, HookContext>({});

// Schema for allowed query properties
export const tenantFqdnQueryProperties = Type.Pick(tenantFqdnSchema, [ 'id', 'fqdn', 'tenantId' ]);
export const tenantFqdnQuerySchema = Type.Intersect(
	[
		querySyntax(tenantFqdnQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type TenantFqdnQuery = Static<typeof tenantFqdnQuerySchema>
export const tenantFqdnQueryValidator = getValidator(tenantFqdnQuerySchema, queryValidator);
export const tenantFqdnQueryResolver = resolve<TenantFqdnQuery, HookContext>({});

export const tenantFqdnUserQueryResolver = resolve<TenantFqdnQuery, HookContext>({
	tenantId: async (value, query, context) => {
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});
