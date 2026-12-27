// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { BadRequest } from '@feathersjs/errors';
import { resolve, virtual } from '@feathersjs/schema';
import { StringEnum, Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { IMAGE_URL_MAX_LENGTH, IMAGE_URL_PATTERN } from '../../hooks/imageUrl';
import { dataValidator, queryValidator } from '../../validators';
import { roomGroupRoleSchema } from '../roomGroupRoles/roomGroupRoles.schema';
import { roomUserRoleSchema } from '../roomUserRoles/roomUserRoles.schema';
import { roomOwnerSchema } from '../roomOwners/roomOwners.schema';
import { roleSchema } from '../roles/roles.schema';

export const VideoCodec = StringEnum([ 'vp8', 'vp9', 'h264', 'h265', 'av1' ]);
export const VideoResolution = StringEnum([ 'low', 'medium', 'high', 'veryhigh', 'ultra' ]);
const videoResolution = (description: string) => ({ ...StringEnum([ 'low', 'medium', 'high', 'veryhigh', 'ultra' ]), description });

// Main data model schema
export const roomSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Room id, assigned by the server.' }),
		name: Type.String({ description: 'Room name, the last part of the meeting address. Stored in lower case (the room server treats names case-insensitively) and without spaces at the start and the end, and unique within the tenant. A name that is empty without those spaces is refused. Cannot be changed after creation.' }),
		description: Type.String({ description: 'Free-text description of the room.' }),
		createdAt: Type.Number({ description: 'Creation time, in milliseconds since 1970-01-01 UTC. Set by the server.' }),
		updatedAt: Type.Number({ description: 'Time of the last change, in milliseconds since 1970-01-01 UTC. Set by the server.' }),
		creatorId: Type.Integer({ description: 'User who created the room. Set by the server.' }),
		tenantId: Type.Integer({ description: 'Tenant the room belongs to. Set by the server to the caller\'s tenant; only a super admin chooses it, when creating. Cannot be changed.' }),

		// Roles and permissions
		owners: Type.Array(Type.Ref(roomOwnerSchema), { description: 'The room\'s owners (read only; managed through `roomOwners`).' }),
		groupRoles: Type.Array(Type.Ref(roomGroupRoleSchema), { description: 'Roles given to groups in this room (read only; managed through `roomGroupRoles`).' }),
		userRoles: Type.Array(Type.Ref(roomUserRoleSchema), { description: 'Roles given to single users in this room (read only; managed through `roomUserRoles`).' }),
		defaultRole: Type.Optional(Type.Ref(roleSchema, { description: 'The default role, resolved from `defaultRoleId` (read only). Left out when the role belongs to another tenant.' })),
		defaultRoleId: Type.Optional(Type.Integer({ description: 'Role given to everyone without a role of their own in this room. Must be a role of the caller\'s tenant.' })),

		// Look and feel
		logo: Type.Optional(Type.String({ description: 'Logo shown in the room: an http(s) URL or a path on the eduMEET server.', maxLength: IMAGE_URL_MAX_LENGTH, pattern: IMAGE_URL_PATTERN })),
		background: Type.Optional(Type.String({ description: 'Background image of the room: an http(s) URL or a path on the eduMEET server.', maxLength: IMAGE_URL_MAX_LENGTH, pattern: IMAGE_URL_PATTERN })),

		// Features of the room
		maxActiveVideos: Type.Number({ description: 'Most videos shown at once. Default 12.' }),
		locked: Type.Boolean({ description: 'Participants wait in the lobby until someone in the room lets them in. Default true.' }),
		reactionsEnabled: Type.Boolean({ description: 'Participants can send reactions. Default true.' }),
		breakoutsEnabled: Type.Boolean({ description: 'Breakout rooms are allowed. Default true.' }),
		chatEnabled: Type.Boolean({ description: 'Chat is enabled. Default true.' }),
		raiseHandEnabled: Type.Boolean({ description: 'Participants can raise their hand. Default true.' }),
		filesharingEnabled: Type.Boolean({ description: 'File sharing is enabled. Default true.' }),
		localRecordingEnabled: Type.Boolean({ description: 'Participants may record locally in their browser. Default true.' }),
		meetingsOnly: Type.Boolean({ description: 'The room is only for scheduled meetings: invitation links carry a meeting token. Changing it re-sends the invitations of the room\'s meetings. Default false.' }),
		attendanceEnabled: Type.Boolean({ description: 'The room keeps a list of who was in each meeting, for its owners (see `attendanceLists`), as long as the tenant allows it with `attendanceDays`. People are told when they enter the meeting. Default false.' }),
		endToEndEncryption: Type.Optional(Type.Boolean({ description: 'End-to-end encryption. Unset means the tenant default or the server configuration; a tenant default with a lock overrides this value.' })),

		// Video settings
		videoCodec: Type.Optional(Type.String({ description: 'Preferred video codec: vp8, vp9, h264, h265 or av1. Unset means the client default.' })),
		simulcast: Type.Optional(Type.Boolean({ description: 'Send video in several qualities. Unset means the client default.' })),
		videoResolution: Type.Optional(videoResolution('Camera resolution. Unset means the client default.')),
		videoFramerate: Type.Optional(Type.Number({ description: 'Camera frame rate. Unset means the client default.' })),

		// Audio settings
		audioCodec: Type.Optional(Type.String({ description: 'Preferred audio codec, for example opus. Unset means the client default.' })),
		autoGainControl: Type.Optional(Type.Boolean({ description: 'Automatic gain control of the microphone. Unset means the client default.' })),
		echoCancellation: Type.Optional(Type.Boolean({ description: 'Echo cancellation. Unset means the client default.' })),
		noiseSuppression: Type.Optional(Type.Boolean({ description: 'Noise suppression. Unset means the client default.' })),
		sampleRate: Type.Optional(Type.Number({ description: 'Audio sample rate in Hz. Unset means the client default.' })),
		channelCount: Type.Optional(Type.Number({ description: 'Number of audio channels. Unset means the client default.' })),
		sampleSize: Type.Optional(Type.Number({ description: 'Audio sample size in bits. Unset means the client default.' })),
		opusStereo: Type.Optional(Type.Boolean({ description: 'Opus: send stereo. Unset means the client default.' })),
		opusDtx: Type.Optional(Type.Boolean({ description: 'Opus: discontinuous transmission, sends less during silence. Unset means the client default.' })),
		opusFec: Type.Optional(Type.Boolean({ description: 'Opus: forward error correction. Unset means the client default.' })),
		opusPtime: Type.Optional(Type.Number({ description: 'Opus: packet duration in milliseconds. Unset means the client default.' })),
		opusMaxPlaybackRate: Type.Optional(Type.Number({ description: 'Opus: highest playback sample rate in Hz. Unset means the client default.' })),

		// Screen sharing settings
		screenSharingCodec: Type.Optional(Type.String({ description: 'Preferred video codec for screen sharing. Unset means the client default.' })),
		screenSharingSimulcast: Type.Optional(Type.Boolean({ description: 'Send screen sharing in several qualities. Unset means the client default.' })),
		screenSharingResolution: Type.Optional(videoResolution('Screen sharing resolution. Unset means the client default.')),
		screenSharingFramerate: Type.Optional(Type.Number({ description: 'Screen sharing frame rate. Unset means the client default.' })),
	},
	{ $id: 'Room', additionalProperties: false }
);
export type Room = Static<typeof roomSchema>
export const roomResolver = resolve<Room, HookContext>({
	owners: virtual(async (room, context) => {
		const data = await context.app.service('roomOwners').find({
			paginate: false,
			query: {
				roomId: room.id
			}
		});

		return data;
	}),
	groupRoles: virtual(async (room, context) => {
		const data = await context.app.service('roomGroupRoles').find({
			paginate: false,
			query: {
				roomId: room.id
			}
		});

		return data;
	}),
	userRoles: virtual(async (room, context) => {
		const data = await context.app.service('roomUserRoles').find({
			paginate: false,
			query: {
				roomId: room.id
			}
		});

		return data;
	}),
	defaultRole: virtual(async (room, context) => {
		if (!room.defaultRoleId) return undefined;

		const role = await context.app.service('roles').get(room.defaultRoleId);

		// A role of another tenant, stored before that was refused or by a super admin.
		return String(role.tenantId ?? '') === String(room.tenantId ?? '') ? role : undefined;
	}),
});

export const roomExternalResolver = resolve<Room, HookContext>({
	logo: async (value) => value ?? undefined,
	background: async (value) => value ?? undefined,
	videoCodec: async (value) => value ?? undefined,
	simulcast: async (value) => value ?? undefined,
	videoResolution: async (value) => value ?? undefined,
	videoFramerate: async (value) => value ?? undefined,
	audioCodec: async (value) => value ?? undefined,
	autoGainControl: async (value) => value ?? undefined,
	echoCancellation: async (value) => value ?? undefined,
	noiseSuppression: async (value) => value ?? undefined,
	sampleRate: async (value) => value ?? undefined,
	channelCount: async (value) => value ?? undefined,
	sampleSize: async (value) => value ?? undefined,
	opusStereo: async (value) => value ?? undefined,
	opusDtx: async (value) => value ?? undefined,
	opusFec: async (value) => value ?? undefined,
	opusPtime: async (value) => value ?? undefined,
	opusMaxPlaybackRate: async (value) => value ?? undefined,
	screenSharingCodec: async (value) => value ?? undefined,
	screenSharingSimulcast: async (value) => value ?? undefined,
	screenSharingResolution: async (value) => value ?? undefined,
	screenSharingFramerate: async (value) => value ?? undefined,
});

// Schema for creating new entries
// The id is left out: the database assigns it. The room server keeps live rooms by id, so a
// chosen id could be the one of a room that was deleted while its meeting was still running.
export const roomDataSchema = Type.Intersect([
	Type.Pick(roomSchema, [ 'name' ], { additionalProperties: false }),
	// Add additional query properties here
	Type.Partial(Type.Omit(roomSchema, [
		'id',
		'name',
		'owners',
		'groupRoles',
		'userRoles',
		'defaultRole',
		'createdAt',
		'updatedAt',
		'creatorId',
	], { additionalProperties: false }))
], { $id: 'RoomData', additionalProperties: false });

export type RoomData = Static<typeof roomDataSchema>
export const roomDataValidator = getValidator(roomDataSchema, dataValidator);
const storedRoomName = (name: string): string => {
	const stored = name.trim().toLowerCase();

	if (!stored) throw new BadRequest('A room name cannot be empty');

	return stored;
};

export const roomDataResolver = resolve<Room, HookContext>({
	// on room-server rooms are case insensitive
	name: async (value, room, context) => storedRoomName(context.data.name),
	createdAt: async () => Date.now(),
	updatedAt: async () => Date.now(),
	creatorId: async (value, room, context) => context.params.user?.id,
	tenantId: async (value, room, context) => context.params.user?.tenantId,
	maxActiveVideos: async (value = 12) => value,
	locked: async (value = true) => value,
	breakoutsEnabled: async (value = true) => value,
	chatEnabled: async (value = true) => value,
	raiseHandEnabled: async (value = true) => value,
	reactionsEnabled: async (value = true) => value,
	filesharingEnabled: async (value = true) => value,
	localRecordingEnabled: async (value = true) => value,
	meetingsOnly: async (value = false) => value,
	attendanceEnabled: async (value = false) => value,
});

// Schema for creating new entries as SUPERADMIN
// Same as roomDataSchema, but allows and requires tenantId in the payload
export const roomDataSuperAdminSchema = Type.Intersect([
	Type.Pick(roomSchema, [ 'name', 'tenantId' ], { additionalProperties: false }),
	// Allow all other fields, including tenantId
	Type.Partial(Type.Omit(roomSchema, [
		'id',
		'name',
		'owners',
		'groupRoles',
		'userRoles',
		'defaultRole',
		'createdAt',
		'updatedAt',
		'creatorId',
	], { additionalProperties: false }))
], { $id: 'RoomDataSuperAdmin', additionalProperties: false });

export type RoomDataSuperAdmin = Static<typeof roomDataSuperAdminSchema>;
export const roomDataSuperAdminValidator = getValidator(roomDataSuperAdminSchema, dataValidator);
export const roomDataSuperAdminResolver = resolve<Room, HookContext>({
	// same behavior as roomDataResolver
	name: async (value, room, context) => storedRoomName(context.data.name),
	createdAt: async () => Date.now(),
	updatedAt: async () => Date.now(),
	creatorId: async (value, room, context) => context.params.user?.id,

	// SUPERADMIN: if tenantId is provided in the body
	// eslint-disable-next-line no-unused-vars, @typescript-eslint/no-unused-vars
	tenantId: async (value, room, context) => value,

	maxActiveVideos: async (value = 12) => value,
	locked: async (value = true) => value,
	breakoutsEnabled: async (value = true) => value,
	chatEnabled: async (value = true) => value,
	raiseHandEnabled: async (value = true) => value,
	reactionsEnabled: async (value = true) => value,
	filesharingEnabled: async (value = true) => value,
	localRecordingEnabled: async (value = true) => value,
	meetingsOnly: async (value = false) => value,
	attendanceEnabled: async (value = false) => value
});

// Schema for updating existing entries
export const roomPatchSchema = Type.Partial(Type.Omit(
	roomSchema,
	[
		'name',
		'owners',
		'groupRoles',
		'userRoles',
		'defaultRole',
		'createdAt',
		'updatedAt',
		'creatorId',
		'tenantId',
	]), {
	$id: 'RoomPatch'
});
export type RoomPatch = Static<typeof roomPatchSchema>
export const roomPatchValidator = getValidator(roomPatchSchema, dataValidator);
export const roomPatchResolver = resolve<Room, HookContext>({
	updatedAt: async () => Date.now()
});

// Schema for allowed query properties
export const roomQueryProperties = Type.Pick(roomSchema, [ 'id', 'tenantId', 'name', 'creatorId' ]);
export const roomQuerySchema = Type.Intersect(
	[
		querySyntax(roomQueryProperties),
		// Add additional query properties here
		Type.Object({ ownedOnly: Type.Optional(Type.Boolean({ description: 'Only the rooms the caller owns, also for tenant admins. Not for super admins.' })) }, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type RoomQuery = Static<typeof roomQuerySchema>
export const roomQueryValidator = getValidator(roomQuerySchema, queryValidator);
export const roomQueryResolver = resolve<RoomQuery, HookContext>({
	tenantId: async (value, query, context) => {
		// Make sure the user is limited to their own tenant
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});
