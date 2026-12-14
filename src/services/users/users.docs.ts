// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in users.ts and hooks/userLookups.ts; test/apidocs.test.ts fails when the generated
// reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import {
	userSchema,
	userQuerySchema,
	userDataAdminSchema,
	userPatchAdminSchema,
	userExternalResolver
} from './users.schema';
import { userPath, userMethods } from './users.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const superAdminOnly = { status: 403, when: 'The caller is not a super admin ("You do not have the correct permissions.").' };

export const userDocs: ServiceDoc = {
	path: userPath,
	methods: userMethods,
	title: 'Users',
	description: [
		'Accounts. A user belongs to one tenant; users who sign in through a tenant\'s identity provider are created',
		'on their first sign-in. Super admins create local accounts with a password.',
		'',
		'**What others see of a user.** Super admins and the tenant\'s admins and owners see every field. Other users of',
		'the tenant see the same users, but another user\'s `name` and `email` only if the tenant shows user details',
		'(`hideUserDetails: false`) or once they have stored that user in `resolvedUsers`; `ssoId` only of themselves.',
		'The password is never returned.',
		'',
		'**Rules.** A tenant\'s rules (`rules`) can refuse to create a user, and can add a user to groups or make them',
		'an admin or owner of the tenant when the user is created or changed.'
	].join('\n'),
	schemas: {
		result: userSchema,
		query: userQuerySchema,
		create: userDataAdminSchema,
		patch: userPatchAdminSchema
	},
	externalResolver: userExternalResolver,
	methodDocs: {
		find: {
			summary: 'List or look up users',
			description: [
				'For everyone but super admins the list holds only users of their own tenant, whatever the query asks for.',
				'Users who are not admins can filter `email` only by the exact address (no `$like`, `$in`, `$ne` or sorting',
				'by it), and cannot filter or sort by `ssoId` at all. Finding a user by e-mail allows storing them in',
				'`resolvedUsers` for the next ten minutes.'
			].join('\n'),
			access: {
				superAdmin: 'All users.',
				tenantAdmin: 'The users of their tenant, with all fields.',
				roomOwner: 'The users of their tenant; names and e-mail addresses as described above.',
				user: 'The users of their tenant; names and e-mail addresses as described above.'
			},
			errors: [
				{ status: 400, when: 'The query does not match the schema, or a user who is not an admin filtered `email` other than by the exact address, or filtered or sorted by `ssoId`.' },
				notAuthenticated
			]
		},
		get: {
			summary: 'Get a user',
			access: {
				superAdmin: 'Any user.',
				tenantAdmin: 'Users of their tenant, with all fields.',
				roomOwner: 'Users of their tenant; names and e-mail addresses as described above.',
				user: 'Users of their tenant; names and e-mail addresses as described above.'
			},
			errors: [
				{ status: 400, when: 'A user who is not an admin added a query on `email` other than the exact address, or on `ssoId`.' },
				notAuthenticated,
				{ status: 404, when: 'No such user, or one of another tenant.' }
			]
		},
		create: {
			summary: 'Create a user',
			description: '`email` and `password` are required. The password is stored as a hash. An address can be used once per tenant.',
			access: {
				superAdmin: 'In any tenant, with any fields.',
				tenantAdmin: 'None.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, or the address is taken in that tenant.' },
				notAuthenticated,
				{ status: 403, when: 'The caller is not a super admin, or a rule of the tenant refuses the user ("Action not allowed by rule").' }
			]
		},
		patch: {
			summary: 'Change a user',
			description: [
				'For everyone but super admins only `name` and `avatar` are taken from the body; other fields are dropped',
				'without an error. `tenantAdmin` and `tenantOwner` are read only: use `tenantAdmins` and `tenantOwners`.'
			].join('\n'),
			access: {
				superAdmin: 'Any field of any user, also `roles` and `password`.',
				tenantAdmin: 'Name and avatar of themselves and of the users of their tenant.',
				roomOwner: 'Their own name and avatar.',
				user: 'Their own name and avatar.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema, or sets an empty name.' },
				notAuthenticated,
				{ status: 403, when: 'The user is someone else and the caller is not a tenant admin or owner ("You are not allowed to edit this user"), or is of another tenant.' },
				{ status: 404, when: 'No such user.' }
			]
		},
		remove: {
			summary: 'Remove a user',
			description: [
				'Also removes what belongs to the user: room ownerships, room roles, group memberships, admin and owner entries.',
				'Refused while the user is the creator of a room, or organises or is invited to a meeting.'
			].join('\n'),
			access: {
				superAdmin: 'Any user.',
				tenantAdmin: 'None.',
				roomOwner: 'None.',
				user: 'None.'
			},
			errors: [
				{ status: 400, when: 'The user created a room, or organises or is invited to a meeting.' },
				notAuthenticated,
				superAdminOnly,
				{ status: 404, when: 'No such user.' }
			]
		}
	}
};
