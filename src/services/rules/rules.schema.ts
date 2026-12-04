// // For more information about this file see https://dove.feathersjs.com/guides/cli/service.schemas.html
import { resolve } from '@feathersjs/schema';
import { Type, getValidator, querySyntax } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { HookContext } from '../../declarations';
import { dataValidator, queryValidator } from '../../validators';

// Main data model schema
export const ruleSchema = Type.Object(
	{
		id: Type.Integer({ description: 'Id of the rule, assigned by the server.' }),
		name: Type.String({ description: 'Name of the rule, for the admins.' }),
		tenantId: Type.Integer({ description: 'The tenant whose sign-ins the rule applies to.' }),
		parameter: Type.String({ description: 'The user attribute the rule looks at: `email`, `name`, `ssoId` or `tenantId`. Empty for `anyone`.' }),
		method: Type.String({ description: 'How `value` is compared: `equals`, `contains`, `startswith`, `endswith`, or `anyone` (matches everyone, tests nothing). E-mail addresses are compared without regard to case.' }),
		negate: Type.Boolean({ description: 'Turns the comparison around ("does not contain" and so on).' }),
		value: Type.String({ description: 'What the attribute is compared with.' }),
		action: Type.String({ description: 'For `gain` rules, what the user gets: `groupUsers` (membership of the group in `accessId`), `tenantAdmins` or `tenantOwners`. Empty for `block` and `allow`.' }),
		type: Type.String({ description: '`block` or `allow` (may the user sign in), or `gain` (what they get when they do).' }),
		accessId: Type.String({ description: 'For `groupUsers`: the id of the group, a group of the same tenant. Empty otherwise.' })
	},
	{ $id: 'Rule', additionalProperties: false }
);
export type Rule = Static<typeof ruleSchema>
export const ruleResolver = resolve<Rule, HookContext>({
	
});

export const ruleExternalResolver = resolve<Rule, HookContext>({});

// Schema for creating new entries
export const ruleDataSchema = Type.Pick(ruleSchema, [ 'name', 'tenantId', 'type', 'parameter', 'method', 'negate', 'action', 'accessId', 'value' ], {
	$id: 'RuleData'
});
export type RuleData = Static<typeof ruleDataSchema>
export const ruleDataValidator = getValidator(ruleDataSchema, dataValidator);
export const ruleDataResolver = resolve<Rule, HookContext>({
	tenantId: async (value, query, context) => {
		// Make sure the user is limited to their own tenant
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	}
});

// Schema for updating existing entries
export const rulePatchSchema = Type.Partial(ruleDataSchema, {
	$id: 'RulePatch'
});
export type RulePatch = Static<typeof rulePatchSchema>
export const rulePatchValidator = getValidator(rulePatchSchema, dataValidator);
export const rulePatchResolver = resolve<Rule, HookContext>({});

// Schema for allowed query properties
export const ruleQueryProperties = Type.Pick(ruleSchema, [ 'id', 'name', 'tenantId', 'type' ]);
export const ruleQuerySchema = Type.Intersect(
	[
		querySyntax(ruleQueryProperties),
		// Add additional query properties here
		Type.Object({}, { additionalProperties: false })
	],
	{ additionalProperties: false }
);
export type RuleQuery = Static<typeof ruleQuerySchema>
export const ruleQueryValidator = getValidator(ruleQuerySchema, queryValidator);
export const ruleQueryResolver = resolve<RuleQuery, HookContext>({
	tenantId: async (value, query, context) => {
		if (context.params.user)
			return context.params.user.tenantId;

		return value;
	},
});
