// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';

// Main data model schema
export const groupSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the group, assigned by the server.' }),
		name: Type.String({ description: 'Name of the group.' }),
		description: Type.String({ description: 'Free-text description.' }),
		tenantId: Type.Integer({ description: 'The tenant the group belongs to.' }),
		// creator id so the owner can delete it
	},
	{ $id: 'Group', additionalProperties: false }
);
export type Group = Static<typeof groupSchema>
export const groupValidator = getValidator(groupSchema, dataValidator);
export const groupResolver = resolve<Group, HookContext>({});

export const groupExternalResolver = resolve<Group, HookContext>({});

// Schema for creating new entries
export const groupDataSchema = Type.Pick(groupSchema, [ 'name', 'tenantId' ], {
	$id: 'GroupData'
});
export type GroupData = Static<typeof groupDataSchema>
export const groupDataValidator = getValidator(groupDataSchema, dataValidator);
export const groupDataResolver = resolve<Group, HookContext>({
	tenantId: async (value, query, context) => {
		// Non-super-admins are pinned to their own tenant. Super admins keep
		// whatever tenantId they sent so they can create groups for any tenant.
		if (notSuperAdmin()(context) && context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});

// Schema for updating existing entries
export const groupPatchSchema = Type.Partial(groupSchema, {
	$id: 'GroupPatch'
});
export type GroupPatch = Static<typeof groupPatchSchema>
export const groupPatchValidator = getValidator(groupPatchSchema, dataValidator);
export const groupPatchResolver = resolve<Group, HookContext>({});

// Schema for allowed query properties
export const groupQueryProperties = Type.Pick(groupSchema, [ 'id', 'name', 'tenantId' ]);
export const groupQuerySchema = Type.Intersect(
	[
		querySyntax(groupQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type GroupQuery = Static<typeof groupQuerySchema>
export const groupQueryValidator = getValidator(groupQuerySchema, queryValidator);
export const groupQueryResolver = resolve<GroupQuery, HookContext>({
	tenantId: async (value, query, context) => {
		// Make sure the user is limited to their own tenant
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});
