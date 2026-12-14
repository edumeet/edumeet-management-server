// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in defaults.ts and hooks/tenantDefault.ts; test/apidocs.test.ts fails when the
// generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	defaultSchema,
	defaultQuerySchema,
	defaultDataSchema,
	defaultPatchSchema,
	defaultExternalResolver
} from './defaults.schema';
import { defaultPath, defaultMethods } from './defaults.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notAdmin = { status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin").' };

export const defaultDocs: ServiceDoc = {
	path: defaultPath,
	methods: defaultMethods,
	title: 'Tenant defaults',
	description: [
		'A tenant\'s room limits, and the settings for its rooms that have no room entry (ad-hoc rooms, opened by',
		'anyone who goes to an unused room name). Some settings also fill in for rooms that do not set their own:',
		'the default role, logo and background. A tenant has at most one entry; without one, the room server\'s own',
		'settings apply.',
		'',
		'A super admin can lock a setting with its `…Lock` field. The tenant\'s admins then cannot change it, and',
		'`endToEndEncryptionLock` also makes `endToEndEncryption` apply to every room of the tenant.',
		'',
		'Every signed-in user can read their tenant\'s entry, so the client can show what a new room will get.'
	].join('\n'),
	schemas: {
		result: defaultSchema,
		query: defaultQuerySchema,
		create: defaultDataSchema,
		patch: defaultPatchSchema
	},
	externalResolver: defaultExternalResolver,
	methodDocs: {
		find: {
			summary: 'List tenant defaults',
			description: 'For everyone but super admins the list holds at most their own tenant\'s entry, whatever the query asks for.',
			access: {
				superAdmin: 'The entries of all tenants.',
				tenantAdmin: 'Their tenant\'s entry.',
				roomOwner: 'Their tenant\'s entry.',
				user: 'Their tenant\'s entry.'
			},
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a tenant\'s defaults',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'Their tenant\'s entry.',
				roomOwner: 'Their tenant\'s entry.',
				user: 'Their tenant\'s entry.'
			},
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of another tenant.' } ]
		},
		create: {
			summary: 'Create a tenant\'s defaults',
			description: 'Creates an empty entry; set the values with a patch afterwards. The body holds only `tenantId`.',
			access: {
				superAdmin: 'For any tenant.',
				tenantAdmin: 'For their own tenant; a `tenantId` in the body is replaced with it.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body holds more than `tenantId`, the tenant already has an entry, or there is no such tenant.' },
				notAuthenticated,
				notAdmin
			]
		},
		patch: {
			summary: 'Change a tenant\'s defaults',
			description: [
				'Changes the fields that are sent. `id` and `defaultRole` are refused: `defaultRole` is read only, set',
				'`defaultRoleId` instead. `tenantId` may be sent only with the entry\'s own tenant (the admin UI sends it back);',
				'the defaults of a tenant cannot be moved to another tenant.',
				'',
				'For a tenant admin some fields are kept as they are, without an error (the admin UI sends the whole entry back):',
				'`numberLimit`, every `…Lock` field, every setting whose lock is set, and `managerManagedRoomNumberLimit` once',
				'it has a value. When nothing else is left, the entry is returned unchanged.'
			].join('\n'),
			access: {
				superAdmin: 'Any field of any tenant\'s entry.',
				tenantAdmin: 'Their tenant\'s entry, except the fields above. The default role must be one of their tenant\'s roles.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema (also when it holds `id` or `defaultRole`), or `tenantId` is not the entry\'s tenant.' },
				notAuthenticated,
				{
					status: 403,
					when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), the entry belongs to another tenant ("You are not in the same tenant"), or the default role is not one of the tenant\'s roles.'
				},
				{ status: 404, when: 'No such entry.' }
			]
		},
		remove: {
			summary: 'Remove a tenant\'s defaults',
			description: 'Without an entry the tenant\'s rooms get the room server\'s own settings, and its room limits no longer apply.',
			access: {
				superAdmin: 'Any entry.',
				tenantAdmin: 'None.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				notAuthenticated,
				{ status: 403, when: 'The caller is not a super admin ("This action is only allowed for administrators").' },
				{ status: 404, when: 'No such entry.' }
			]
		}
	}
};
