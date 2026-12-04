// API reference for this service: see docs/api/README.md. Keep the access rules in step with
// the hooks in rules.ts; test/apidocs.test.ts fails when the generated reference is stale.
import type { ServiceDoc } from '../../apidocs/types';
import { ruleSchema, ruleQuerySchema, ruleDataSchema, rulePatchSchema, ruleExternalResolver } from './rules.schema';
import { rulePath, ruleMethods } from './rules.shared';

const none = 'None.';
const notAuthenticated = { status: 401, when: 'No valid access token.' };
const notAdmin = { status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin").' };
const badBody = {
	status: 400,
	when: 'The body does not match the schema, or a rule would grant super admin ("Rules can no longer grant super admin; make a user super admin directly").'
};

export const ruleDocs: ServiceDoc = {
	path: rulePath,
	methods: ruleMethods,
	title: 'Rules',
	description: [
		'A tenant\'s rules decide who may sign in (`block` and `allow`) and what users get when they do (`gain`).',
		'',
		'**When they apply:** at every sign-in through the tenant\'s identity provider, at `POST /token-refresh` for such',
		'users, and when a super admin creates a user of the tenant. Rules look at `email`, `name`, `ssoId` and `tenantId`.',
		'',
		'**`block` and `allow`:** the most specific matching rule decides: `equals` beats `contains`, `startswith`,',
		'`endswith` and every negated comparison, which beat `anyone`. Between equally specific rules, `block` wins. When',
		'no rule matches, the user may sign in, so a tenant closes itself with a `block` rule using `anyone`. A refused',
		'sign-in through the identity provider ends on the sign-in page with "Action not allowed by rule"; a refused',
		'`POST /token-refresh` or user creation answers 403 with that message. Super admins, and admins and owners of the',
		'tenant who already have an account, are not stopped by a rule.',
		'',
		'**`gain`:** each matching rule adds the user to a group of the tenant, or to its admins or owners, if they are not',
		'there yet. Nothing is taken away when a rule stops matching.',
		'',
		'**Unverified addresses:** when the identity provider has not marked the address as verified (`email_verified`)',
		'and the tenant does not trust its addresses (`trust_email` in `tenantOAuths`), the address passes no `allow` rule',
		'and earns nothing from a `gain` rule. `block` rules still apply to it, and a negated `block` rule on `email` (for',
		'example "does not end with `@uni.example`") refuses the user. Rules on the other attributes apply as usual.',
		'`POST /token-refresh` decides `block` and `allow` the same way for an account whose address is unverified.',
		'',
		'`type`, `method` and `action` are plain strings: an unknown value is saved (the server logs a warning), but the',
		'rule never matches or grants anything. A `groupUsers` rule naming a group of another tenant grants nothing.',
		'',
		'Only tenant admins and owners, and super admins, can see and change the rules.'
	].join('\n'),
	schemas: { result: ruleSchema, query: ruleQuerySchema, create: ruleDataSchema, patch: rulePatchSchema },
	externalResolver: ruleExternalResolver,
	methodDocs: {
		find: {
			summary: 'List rules',
			description: 'For a tenant admin or owner the list holds only their own tenant\'s rules, whatever the query asks for.',
			access: {
				superAdmin: 'The rules of all tenants.',
				tenantAdmin: 'Their tenant\'s rules.',
				roomOwner: none,
				user: none
			},
			errors: [ notAuthenticated, notAdmin ]
		},
		get: {
			summary: 'Get a rule',
			access: {
				superAdmin: 'Any rule.',
				tenantAdmin: 'Their tenant\'s rules.',
				roomOwner: none,
				user: none
			},
			errors: [ notAuthenticated, notAdmin, { status: 404, when: 'No such rule, or one of another tenant.' } ]
		},
		create: {
			summary: 'Create a rule',
			description: 'Every field is required. For a tenant admin or owner, `tenantId` is replaced with their own tenant.',
			access: {
				superAdmin: 'In any tenant.',
				tenantAdmin: 'In their tenant.',
				roomOwner: none,
				user: none
			},
			errors: [ badBody, notAuthenticated, notAdmin ]
		},
		patch: {
			summary: 'Change a rule',
			description: 'For a tenant admin or owner, a `tenantId` in the body is replaced with their own tenant.',
			access: {
				superAdmin: 'Any rule, also moving it to another tenant.',
				tenantAdmin: 'Their tenant\'s rules.',
				roomOwner: none,
				user: none
			},
			errors: [ badBody, notAuthenticated, notAdmin, { status: 404, when: 'No such rule, or one of another tenant.' } ]
		},
		remove: {
			summary: 'Remove a rule',
			description: 'Takes nothing back that the rule granted.',
			access: {
				superAdmin: 'Any rule.',
				tenantAdmin: 'Their tenant\'s rules.',
				roomOwner: none,
				user: none
			},
			errors: [
				notAuthenticated,
				{ status: 403, when: 'The caller is not a tenant admin or owner ("Not a tenant admin"), or the rule belongs to another tenant ("You are not in the same tenant").' },
				{ status: 404, when: 'No such rule.' }
			]
		}
	}
};
