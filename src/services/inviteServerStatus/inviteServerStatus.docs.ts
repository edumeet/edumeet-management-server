// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in inviteServerStatus.ts; test/apidocs.test.ts fails when the generated reference is
// stale.
import type { ServiceDoc } from '../../apidocs/types';
import { inviteServerStatusPath, inviteServerStatusMethods, inviteServerStatusSchema } from './inviteServerStatus';

export const inviteServerStatusDocs: ServiceDoc = {
	path: inviteServerStatusPath,
	methods: inviteServerStatusMethods,
	title: 'Invitation server status',
	description: [
		'Whether the server configuration has what invitations by mail need. The admin UI uses it to warn tenant',
		'admins before they set up invitations. It tells only whether each setting is there, never its value.'
	].join('\n'),
	schemas: {},
	methodDocs: {
		find: {
			summary: 'Get the invitation server status',
			description: 'Takes no query.',
			access: {
				superAdmin: 'Allowed.',
				tenantAdmin: 'Allowed.',
				roomOwner: 'None.',
				user: 'None.'
			},
			response: { status: 200, description: 'The status: one object, not a page.', schema: inviteServerStatusSchema },
			errors: [
				{ status: 401, when: 'No valid access token.' },
				{ status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin").' }
			]
		}
	}
};
