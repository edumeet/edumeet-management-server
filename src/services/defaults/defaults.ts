// For more information about this file see https://dove.feathersjs.com/guides/cli/service.html
import { authenticate } from '@feathersjs/authentication';

import { hooks as schemaHooks } from '@feathersjs/schema';

import {
	defaultDataValidator,
	defaultPatchValidator,
	defaultQueryValidator,
	defaultResolver,
	defaultExternalResolver,
	defaultDataResolver,
	defaultPatchResolver,
	defaultQueryResolver
} from './defaults.schema';

import type { Application } from '../../declarations';
import { DefaultService, getOptions } from './defaults.class';
import { defaultPath, defaultMethods } from './defaults.shared';
import { iff } from 'feathers-hooks-common';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';
import { notInSameTenantByContextId } from '../../hooks/notSameTenant';
import { emptyPatchKeepsEntry, stripLocks, tenantDefault, tenantIdUnchanged } from '../../hooks/tenantDefault';
import { isTenantAdmin } from '../../hooks/isTenantAdmin';
import { adminOnly } from '../../hooks/adminOnly';
import { normalizeDefaults } from '../../hooks/normalizeDefaults';
import { referencesInCallerTenant } from '../../hooks/referencesInCallerTenant';

export * from './defaults.class';
export * from './defaults.schema';

// A configure function that registers the service and its hooks via `app.configure`
export const defaults = (app: Application) => {
	// Register our service on the Feathers application
	app.use(defaultPath, new DefaultService(getOptions(app)), {
		// A list of all methods this service exposes externally
		methods: defaultMethods,
		// You can add additional custom events to be sent to clients here
		events: []
	});
	// Initialize hooks
	app.service(defaultPath).hooks({
		around: {
			all: [
				authenticate('jwt'),
				schemaHooks.resolveExternal(defaultExternalResolver),
				schemaHooks.resolveResult(defaultResolver)
			]
		},
		before: {
			all: [ schemaHooks.validateQuery(defaultQueryValidator), iff(notSuperAdmin(), schemaHooks.resolveQuery(defaultQueryResolver)) ],
			// users should be able to get/find defaults, for preview of the default state
			find: [],
			get: [],
			create: [
				iff(notSuperAdmin(), isTenantAdmin),
				// numberLimit is super-admin only — strip it from create requests by tenant admins
				iff(notSuperAdmin(), (context) => { delete context.data['numberLimit']; }),
				iff(notSuperAdmin(), stripLocks),
				normalizeDefaults,
				schemaHooks.validateData(defaultDataValidator),
				// the tenant's default role must be one of its own roles
				iff(notSuperAdmin(), referencesInCallerTenant([ 'defaultRoleId' ])),
				schemaHooks.resolveData(defaultDataResolver) ],
			patch: [
				iff(notSuperAdmin(), isTenantAdmin),
				// Verify the *record's* tenant matches the user's, not just the body's
				// tenantId — otherwise a tenant admin can patch another tenant's row by id.
				iff(notSuperAdmin(), notInSameTenantByContextId),
				tenantIdUnchanged,
				iff(notSuperAdmin(), tenantDefault),
				normalizeDefaults,
				schemaHooks.validateData(defaultPatchValidator),
				iff(notSuperAdmin(), referencesInCallerTenant([ 'defaultRoleId' ])),
				schemaHooks.resolveData(defaultPatchResolver),
				emptyPatchKeepsEntry ],
			remove: [
				iff(notSuperAdmin(), adminOnly),
				// currently locked for super admin only
				// iff(notSuperAdmin(), notInSameTenantByContextId)
			]
		},
		after: {
			all: []
		},
		error: {
			all: []
		}
	});
};

// Add this service to the service type index
declare module '../../declarations' {
	interface ServiceTypes {
		[defaultPath]: DefaultService
	}
}
