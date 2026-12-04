// For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve, virtual } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';
import { passwordHash } from '@feathersjs/authentication-local';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';
import { jsonColumn } from '../../hooks/jsonColumn';

// Main data model schema
export const userSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the user, assigned by the server.' }),
		ssoId: Type.Optional(Type.String({ description: 'The user\'s id at the tenant\'s identity provider; set when they sign in through it.' })),
		// false when the stored address is an unverified claim of the identity provider
		emailVerified: Type.Optional(Type.Union([ Type.Boolean(), Type.Null() ], { description: 'Whether the identity provider reported the address as verified; `null` when it said nothing.' })),
		tenantId: Type.Optional(Type.Integer({ description: 'The user\'s tenant. Users without one are only super admins and the room servers\' account.' })),
		email: Type.String({ description: 'E-mail address; used to sign in with a password and to send invitations. Unique within the tenant.' }),
		password: Type.Optional(Type.String({ description: 'Write only: the password for signing in without an identity provider. Stored as a hash, never returned.' })),
		name: Type.Optional(Type.String({ description: 'Display name.' })),
		avatar: Type.Optional(Type.String({ description: 'URL of the user\'s picture.' })),
		tenantAdmin: Type.Boolean({ description: 'Read only: whether the user is in `tenantAdmins` of their tenant.' }),
		tenantOwner: Type.Boolean({ description: 'Read only: whether the user is in `tenantOwners` of their tenant.' }),
		roles: Type.Optional(Type.Array(Type.String(), { description: 'Installation-wide roles: `super-admin`, or `edumeet-server` for the room servers\' account. Only super admins set them.' })),
		createdAt: Type.Number({ description: 'Creation time, in milliseconds since 1970-01-01 UTC. Set by the server.' }),
		updatedAt: Type.Number({ description: 'Time of the last change, in milliseconds since 1970-01-01 UTC. Set by the server.' })
	},
	{ $id: 'User', additionalProperties: false }
);
export type User = Static<typeof userSchema>
export const userResolver = resolve<User, HookContext>({
	tenantAdmin: virtual(async (user, context) => {
		const { total } = await context.app.service('tenantAdmins').find({
			query: {
				tenantId: user.tenantId,
				userId: user.id
			}
		});

		return total > 0;
	}),
	tenantOwner: virtual(async (user, context) => {
		const { total } = await context.app.service('tenantOwners').find({
			query: {
				tenantId: user.tenantId,
				userId: user.id
			}
		});

		return total > 0;
	})
});

export const userExternalResolver = resolve<User, HookContext>({
	// The password should never be visible externally
	password: async () => undefined
});

// Schema for creating new users
export const userDataSchema = Type.Pick(
	Type.Required(userSchema),
	[ 'email', 'password', 'tenantId' ], {
		$id: 'UserData',
		additionalProperties: false
	}
);
export const userDataAdminSchema = Type.Intersect([
	Type.Pick(userSchema, [ 'email', 'password' ], { additionalProperties: false }),
	Type.Partial(Type.Omit(userSchema, [ 'email', 'password' ]), { additionalProperties: false })
], { $id: 'UserDataAdmin', additionalProperties: false });
export type UserData = Static<typeof userDataSchema>
export const userDataValidator = getValidator(userDataSchema, dataValidator);
export const userDataAdminValidator = getValidator(userDataAdminSchema, dataValidator);
export const userDataResolver = resolve<User, HookContext>({
	password: passwordHash({ strategy: 'local' }),
	roles: jsonColumn,
	createdAt: async () => Date.now(),
	updatedAt: async () => Date.now()
});

export const userPatchAdminSchema = Type.Partial(userSchema, { $id: 'UserPatchAdmin' });

// Schema for updating existing users
export const userPatchSchema = Type.Partial(Type.Omit(
	userSchema,
	[ 'email', 'tenantId', 'ssoId', 'tenantAdmin', 'tenantOwner' ]),
{ $id: 'UserPatch' }
);
export type UserPatch = Static<typeof userPatchSchema>
export const userPatchValidator = getValidator(userPatchSchema, dataValidator);
export const userPatchAdminValidator = getValidator(userPatchAdminSchema, dataValidator);
export const userPatchResolver = resolve<User, HookContext>({
	password: passwordHash({ strategy: 'local' }),
	roles: jsonColumn,
	updatedAt: async () => Date.now()
});

// Schema for allowed query properties
export const userQueryProperties = Type.Pick(userSchema, [ 'id', 'ssoId', 'tenantId', 'email' ]);
export const userQuerySchema = Type.Intersect(
	[
		querySyntax(userQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type UserQuery = Static<typeof userQuerySchema>
export const userQueryValidator = getValidator(userQuerySchema, queryValidator);
export const userQueryResolver = resolve<UserQuery, HookContext>({
	// A user without a tenant belongs to no tenant's list: they see only themselves. Without
	// this the tenant below stays open and they would see the users of every tenant.
	id: async (value, query, context) => {
		const user = context.params.user;

		if (user && user.tenantId == null)
			return user.id;

		return value;
	},
	// Authenticated users can only query within their tenant
	tenantId: async (value, query, context) => {
		if (context.params.user?.tenantId != null) {
			return parseInt(String(context.params.user.tenantId));
		}

		return value;
	}
});

export const userTenantManagerQueryResolver = resolve<UserQuery, HookContext>({
	// If there is a user (TenantAdmin/Owner), they are allowed to see their own tenant data
	tenantId: async (value, query, context) => {
		if (context.params.user?.tenantId)
			return context.params.user.tenantId;

		return value;
	}
});
