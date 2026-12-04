// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in permissions.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { permissionSchema, permissionQuerySchema, permissionExternalResolver } from './permissions.schema';
import { permissionPath, permissionMethods } from './permissions.shared';

const notAuthenticated = { status: 401, when: 'No valid access token.' };
const everyone = 'All permissions.';

export const permissionDocs: ServiceDoc = {
	path: permissionPath,
	methods: permissionMethods,
	title: 'Permissions',
	description: [
		'The things a role can allow in a room, such as `MODERATE_ROOM` or `SHARE_SCREEN`. The list is fixed: the room',
		'server knows these names, and migrations add new ones. Roles get them through `rolePermissions`.'
	].join('\n'),
	schemas: { result: permissionSchema, query: permissionQuerySchema },
	externalResolver: permissionExternalResolver,
	methodDocs: {
		find: {
			summary: 'List permissions',
			access: { superAdmin: everyone, tenantAdmin: everyone, roomOwner: everyone, user: everyone },
			errors: [ notAuthenticated ]
		},
		get: {
			summary: 'Get a permission',
			access: { superAdmin: 'Any.', tenantAdmin: 'Any.', roomOwner: 'Any.', user: 'Any.' },
			errors: [ notAuthenticated, { status: 404, when: 'No such permission.' } ]
		}
	}
};
