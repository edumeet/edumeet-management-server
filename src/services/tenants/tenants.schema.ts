// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';
import { jsonColumn } from '../../hooks/jsonColumn';

// Main data model schema
export const tenantSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Tenant id, assigned by the server. Rooms, users and every other setting of a tenant refer to it as `tenantId`.' }),
		name: Type.String({ description: 'Name of the tenant, shown in the admin UI. Need not be unique.' }),
		description: Type.Optional(Type.String({ description: 'Free-text description.' })),
		hideUserDetails: Type.Optional(Type.Boolean({ description: 'Whether the tenant\'s users who are not admins see another user\'s name and e-mail address only after looking that user up by exact address. `false`: they see those of all users of the tenant. A new tenant starts with `true`.' })),
		allowedMediaNodeRegions: Type.Optional(Type.Array(Type.String(), { description: 'The media node regions the tenant\'s rooms may use. Empty or not set: the room server\'s own setting, by default any region. Set by a super admin.' })),
		// disabled | tokenOnly | all: who may join this tenant's rooms as a headless bot
		botPolicy: Type.Optional(Type.Union([ Type.Literal('disabled'), Type.Literal('tokenOnly'), Type.Literal('all') ], { description: 'Who may join the tenant\'s rooms as a headless bot: nobody (`disabled`), only bots with a token from the tenant (`tokenOnly`), or any bot (`all`).' })),
		// The language of the mail this tenant sends and the default for new meeting
		// invitations, as a translation file code; empty means English.
		locale: Type.Optional(Type.Union([ Type.String({ minLength: 2, maxLength: 8, pattern: '^[a-z]{2,3}(-[a-z]{2})?$' }), Type.Null() ], { description: 'Language of the mail the tenant sends and the default for new meeting invitations, as the code of a translation file (`nb`, `de`, `pt-br`). `null` or not set: English.' })),
		// How many bot jobs one room, breakout rooms included, may run at the same time;
		// empty means the room-server's own value, which is also the most a tenant gets.
		maxBotJobsPerRoom: Type.Optional(Type.Union([ Type.Integer({ minimum: 1, maximum: 100 }), Type.Null() ], { description: 'How many bot jobs one room, breakout rooms included, may run at the same time. The room server\'s own value is the most a tenant gets; `null` or not set means that value.' })),
	},
	{ $id: 'Tenant', additionalProperties: false }
);
export type Tenant = Static<typeof tenantSchema>
export const tenantResolver = resolve<Tenant, HookContext>({});

export const tenantExternalResolver = resolve<Tenant, HookContext>({});

// Schema for creating new entries
export const tenantDataSchema = Type.Pick(tenantSchema, [ 'name', 'description', 'hideUserDetails', 'allowedMediaNodeRegions', 'botPolicy', 'locale', 'maxBotJobsPerRoom' ], {
	$id: 'TenantData'
});
export type TenantData = Static<typeof tenantDataSchema>
export const tenantDataValidator = getValidator(tenantDataSchema, dataValidator);
export const tenantDataResolver = resolve<Tenant, HookContext>({
	allowedMediaNodeRegions: jsonColumn
});

// Schema for updating existing entries
export const tenantPatchSchema = Type.Partial(tenantDataSchema, {
	$id: 'TenantPatch'
});
export type TenantPatch = Static<typeof tenantPatchSchema>
export const tenantPatchValidator = getValidator(tenantPatchSchema, dataValidator);
export const tenantPatchResolver = resolve<Tenant, HookContext>({
	allowedMediaNodeRegions: jsonColumn
});

// Schema for allowed query properties
export const tenantQueryProperties = Type.Pick(tenantSchema, [ 'id', 'name' ]);
export const tenantQuerySchema = Type.Intersect(
	[
		querySyntax(tenantQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type TenantQuery = Static<typeof tenantQuerySchema>
export const tenantQueryValidator = getValidator(tenantQuerySchema, queryValidator);
export const tenantQueryResolver = resolve<TenantQuery, HookContext>({
	id: async (value, query, context) => {
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});
