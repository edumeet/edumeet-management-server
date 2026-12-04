// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in resolvedUsers.ts and hooks/userLookups.ts; test/apidocs.test.ts fails when the
// generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { resolvedUserSchema, resolvedUserQuerySchema, resolvedUserDataSchema, resolvedUserExternalResolver } from './resolvedUsers.schema';
import { resolvedUserPath, resolvedUserMethods } from './resolvedUsers.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const own = 'Their own entries.';

export const resolvedUserDocs: ServiceDoc = {
	path: resolvedUserPath,
	methods: resolvedUserMethods,
	title: 'Resolved users',
	description: [
		'The users whose name and e-mail address someone may see in a tenant that hides user details',
		'(`hideUserDetails`). Each entry belongs to the user who stored it (`userId`) and names the user they found',
		'(`resolvedUserId`). The admin UI stores one when someone looks a user up by exact e-mail address, for example',
		'to make them a room owner.'
	].join('\n'),
	schemas: { result: resolvedUserSchema, query: resolvedUserQuerySchema, create: resolvedUserDataSchema },
	externalResolver: resolvedUserExternalResolver,
	methodDocs: {
		find: {
			summary: 'List resolved users',
			access: { superAdmin: 'The entries of all users.', tenantAdmin: own, roomOwner: own, user: own },
			errors: [ notAuthenticated ]
		},
		create: {
			summary: 'Store a resolved user',
			description: [
				'The body names only `resolvedUserId`; the entry belongs to the caller. Users who are not admins can store',
				'only a user they found with `GET /users?email=<exact address>` in the last ten minutes.'
			].join('\n'),
			access: {
				superAdmin: 'Any user.',
				tenantAdmin: 'Any user.',
				roomOwner: 'A user they have just looked up by e-mail address.',
				user: 'A user they have just looked up by e-mail address.'
			},
			errors: [
				{ status: 400, when: 'The body does not match the schema (for example it names `userId`), or the entry exists already.' },
				notAuthenticated,
				{ status: 403, when: 'The caller has not looked the user up by e-mail address ("Look the user up by e-mail address first").' }
			]
		},
		remove: {
			summary: 'Remove a resolved user',
			access: { superAdmin: 'Any entry.', tenantAdmin: own, roomOwner: own, user: own },
			errors: [ notAuthenticated, { status: 404, when: 'No such entry, or one of another user.' } ]
		}
	}
};
