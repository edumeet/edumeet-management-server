// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in botVerify.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { botVerifyPath, botVerifyMethods, botVerifyDataSchema, botVerdictSchema } from './botVerify';

const none = 'None.';

export const botVerifyDocs: ServiceDoc = {
	path: botVerifyPath,
	methods: botVerifyMethods,
	title: 'Bot check',
	description: [
		'For the room servers: they ask here whether a headless bot may join a room of a tenant. The answer follows the',
		'tenant\'s `botPolicy` and, for a bot with a token, the tenant\'s bot keys and their address ranges, so a change',
		'applies to the next bot without a restart. Not for other clients.'
	].join('\n'),
	schemas: { create: botVerifyDataSchema },
	methodDocs: {
		create: {
			summary: 'Check a bot',
			description: [
				'- Policy `disabled`: refused (`botsNotAllowed`).',
				'- Policy `tokenOnly`: refused without a token (`botsNotAllowed`).',
				'- Policy `all` and no token: admitted, `verified: false`.',
				'- With a token (`tokenOnly` or `all`): admitted with `verified: true` when it belongs to an enabled bot key of',
				'  this tenant and `address` is in that key\'s ranges; otherwise refused (`botTokenRejected`), without saying why.',
				'',
				'An admitted bot key gets its `lastUsedAt` set.'
			].join('\n'),
			access: {
				superAdmin: 'Allowed (the room servers\' account counts as super admin).',
				tenantAdmin: none,
				roomOwner: none,
				user: none
			},
			response: { status: 201, description: 'Whether the bot may join.', schema: botVerdictSchema },
			errors: [
				{ status: 400, when: 'The body has no valid `tenantId` ("tenantId required") or no `address` ("address required").' },
				{ status: 401, when: 'No valid access token.' },
				{ status: 403, when: 'The caller is not a super admin ("You do not have the correct permissions.").' },
				{ status: 404, when: 'No such tenant.' }
			]
		}
	}
};
