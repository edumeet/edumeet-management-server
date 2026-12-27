// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve, virtual } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { IMAGE_URL_MAX_LENGTH, IMAGE_URL_PATTERN } from '../../hooks/imageUrl';
import { dataValidator, queryValidator } from '../../validators';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';

// Main data model schema
export const defaultSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the entry, assigned by the server.' }),
		tenantId: Type.Integer({ description: 'The tenant. A tenant has at most one entry.' }),
		// # OVERRIDE
		// tenant limits (should require super admin)
		numberLimit: Type.Optional(Type.Number({ description: 'The most rooms the tenant may have. Not set: no limit. Only a super admin sets it. How the three room limits apply: see creating a room.' })), // (number of managed rooms that can be created by tenant), -unlimited-
		liveNumberLimit: Type.Optional(Type.Number({ description: 'Meant as the most rooms of the tenant open at the same time. Stored, but not applied by the room server.' })), // (number of managed rooms that can be created by tenant at the same time on the room server), _unlimited_
		userManagedRoomNumberLimit: Type.Optional(Type.Number({ description: 'The most rooms one user who is not a tenant admin or owner may create. Not set: no limit.' })), // (number of managed rooms that can be created by a single user), _unlimited_
		managerManagedRoomNumberLimit: Type.Optional(Type.Number({ description: 'The most rooms one tenant admin or owner may create. Not set: no limit. A tenant admin can set it only while it is not set; after that only a super admin changes it.' })), // (number of managed rooms that can be created by a single user), -unlimited- (if user-room-limit is set to 0, this would meant that only admins can create rooms)
		//  room features (if disabled here, no one will able to turn it on, if not set they will have the default behaviour)
		
		disableUnmanaged: Type.Optional(Type.Boolean({ description: 'Closes rooms that have no room entry (ad-hoc rooms): they start locked, and no role lets anyone past the lock.' })),
		disableUnmanagedLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `disableUnmanaged`.' })),
		endToEndEncryption: Type.Optional(Type.Boolean({ description: 'End-to-end encryption for the tenant\'s ad-hoc rooms, and for rooms that do not set it themselves. Not set: the room server\'s own setting.' })),
		endToEndEncryptionLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `endToEndEncryption`, and it applies to every room of the tenant, also those that set their own.' })),
		lockedUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether rooms that have no room entry (ad-hoc rooms) start locked, so that newcomers wait in the lobby. When the tenant has a defaults entry, not set counts as `false`.' })),
		raiseHandEnabledUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether raising a hand is on in rooms that have no room entry (ad-hoc rooms). When the tenant has a defaults entry, not set counts as `false`.' })),
		localRecordingEnabledUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether local recording is on in rooms that have no room entry (ad-hoc rooms). When the tenant has a defaults entry, not set counts as `false`.' })),
		lockedLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `lockedUnmanaged`.' })),
		raiseHandEnabledLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `raiseHandEnabledUnmanaged`.' })),
		localRecordingEnabledLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `localRecordingEnabledUnmanaged`.' })),

		chatEnabledUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether chat is on in rooms that have no room entry (ad-hoc rooms). When the tenant has a defaults entry, not set counts as `false`.' })),
		reactionsEnabledUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether reactions are on in rooms that have no room entry (ad-hoc rooms). When the tenant has a defaults entry, not set counts as `false`.' })),
		breakoutsEnabledUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether breakout rooms are on in rooms that have no room entry (ad-hoc rooms). When the tenant has a defaults entry, not set counts as `false`.' })),
		filesharingEnabledUnmanaged: Type.Optional(Type.Boolean({ description: 'Whether file sharing is on in rooms that have no room entry (ad-hoc rooms). When the tenant has a defaults entry, not set counts as `false`.' })),
		chatEnabledLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `chatEnabledUnmanaged`.' })),
		reactionsEnabledLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `reactionsEnabledUnmanaged`.' })),
		breakoutsEnabledLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `breakoutsEnabledUnmanaged`.' })),
		filesharingEnabledLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `filesharingEnabledUnmanaged`.' })),
		maxMeetingMinutesUnmanaged: Type.Optional(Type.Union([ Type.Integer({ minimum: 0, maximum: 1440 }), Type.Null() ], { description: 'Longest meeting in rooms that have no room entry (ad-hoc rooms), in minutes, counted from when the room opens. When the time is up, the room server ends the meeting; participants are warned one minute before. At most `1440` (24 hours). `0`: no limit. `null` or not set: the room server\'s own setting.' })),
		maxMeetingMinutesLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `maxMeetingMinutesUnmanaged`.' })),
		attendanceDays: Type.Optional(Type.Union([ Type.Integer({ minimum: 1, maximum: 365 }), Type.Null() ], { description: 'Allows the tenant\'s rooms to keep attendance lists (see `attendanceLists`), and for how many days a list is kept. A room keeps them only when it has `attendanceEnabled`. A change is for new lists; `null` or not set: no new lists.' })),
		attendanceDaysLock: Type.Optional(Type.Boolean({ description: 'Set by a super admin: tenant admins cannot change `attendanceDays`.' })),
		
		// room sensitive feature settings (override)
		tracker: Type.Optional(Type.String({ description: 'WebTorrent tracker for file sharing in all the tenant\'s rooms. Not set: the room server\'s own setting.' })),
		maxFileSize: Type.Optional(Type.Number({ description: 'Largest file that may be shared in the tenant\'s rooms, in megabytes. Not set: the room server\'s own setting.' })),
		background: Type.Optional(Type.String({ maxLength: IMAGE_URL_MAX_LENGTH, pattern: IMAGE_URL_PATTERN, description: 'Background image for ad-hoc rooms and rooms that do not set one: an http(s) URL or a path on the eduMEET server.' })),
		logo: Type.Optional(Type.String({ maxLength: IMAGE_URL_MAX_LENGTH, pattern: IMAGE_URL_PATTERN, description: 'Logo for ad-hoc rooms and rooms that do not set one: an http(s) URL or a path on the eduMEET server.' })),
		// # defaults
		// roleid for default role used as a fallback 
		defaultRoleId: Type.Optional(Type.Integer({ description: 'The role everyone gets in ad-hoc rooms and in rooms that do not set a default role. Must be a role of the tenant.' })),
		defaultRole: Type.Object(
			{
				id: Type.Integer(),
				name: Type.String(),
				description: Type.Optional(Type.String()),
				permissions: Type.Array(Type.Object(
					{
						id: Type.Integer(),
						name: Type.String(),
						description: Type.Optional(Type.String()),
					},
					{ $id: 'Permission', additionalProperties: false }
				)), // Array of permissions
				tenantId: Type.Integer(),
			},
			{ $id: 'Role', additionalProperties: false, description: 'The default role with its permissions, as `roles` returns it. Read only: set `defaultRoleId`.' }
		),
		// role that can be used as a permission limitter
		// tenantPermissionLimitRole: Type.Optional(Type.Number()),

	},
	{ $id: 'Defaults', additionalProperties: false }
);
export type Default = Static<typeof defaultSchema>
export const defaultValidator = getValidator(defaultSchema, dataValidator);
export const defaultResolver = resolve<Default, HookContext>({
	defaultRole: virtual(async (room, context) => {
		if (room.defaultRoleId)
			return context.app.service('roles').get(room.defaultRoleId);
	}),
});

export const defaultExternalResolver = resolve<Default, HookContext>({});

// Schema for creating new entries
export const defaultDataSchema = Type.Pick(defaultSchema, [
	'tenantId',
], {
	$id: 'DefaultsData'
});
export type DefaultData = Static<typeof defaultDataSchema>
export const defaultDataValidator = getValidator(defaultDataSchema, dataValidator);
export const defaultDataResolver = resolve<Default, HookContext>({
	tenantId: async (value, query, context) => {
		// Non-super-admins are pinned to their own tenant; super admins keep the
		// tenantId they chose in the create dialog. (Mirrors roleDataResolver.)
		if (notSuperAdmin()(context) && context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});

// Schema for updating existing entries. `id` is the entry's, and `defaultRole` is read only
// (set `defaultRoleId`); neither is a column a patch can write, so both are refused.
export const defaultPatchSchema = Type.Partial(Type.Omit(defaultSchema, [ 'id', 'defaultRole' ]), {
	$id: 'DefaultsPatch',
	additionalProperties: false
});
export type DefaultPatch = Static<typeof defaultPatchSchema>
export const defaultPatchValidator = getValidator(defaultPatchSchema, dataValidator);
export const defaultPatchResolver = resolve<Default, HookContext>({});

// Schema for allowed query properties
export const defaultQueryProperties = Type.Pick(defaultSchema, [ 'id', 'tenantId' ]);
export const defaultQuerySchema = Type.Intersect(
	[
		querySyntax(defaultQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type DefaultQuery = Static<typeof defaultQuerySchema>
export const defaultQueryValidator = getValidator(defaultQuerySchema, queryValidator);
export const defaultQueryResolver = resolve<DefaultQuery, HookContext>({
	tenantId: async (value, query, context) => {
		// Make sure the user is limited to their own tenant
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});
