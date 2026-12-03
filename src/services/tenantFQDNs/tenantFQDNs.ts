// For more information about this file see https://dove.feathersjs.com/guides/cli/service.html
import { authenticate } from '@feathersjs/authentication';

import { hooks as schemaHooks } from '@feathersjs/schema';

import {
	tenantFqdnDataValidator,
	tenantFqdnPatchValidator,
	tenantFqdnQueryValidator,
	tenantFqdnResolver,
	tenantFqdnExternalResolver,
	tenantFqdnDataResolver,
	tenantFqdnPatchResolver,
	tenantFqdnQueryResolver,
	tenantFqdnUserQueryResolver
} from './tenantFQDNs.schema';

import type { Application } from '../../declarations';
import { TenantFqdnService, getOptions } from './tenantFQDNs.class';
import { tenantFqdnPath, tenantFqdnMethods } from './tenantFQDNs.shared';
import { iff, preventChanges } from 'feathers-hooks-common';
import { Forbidden } from '@feathersjs/errors';
import type { HookContext, NextFunction } from '../../declarations';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';
import { isTenantAdmin } from '../../hooks/isTenantAdmin';
import { notInSameTenantByContextId } from '../../hooks/notSameTenant';
import { pinTenantToCaller } from '../../hooks/pinTenantToCaller';

export * from './tenantFQDNs.class';
export * from './tenantFQDNs.schema';

// Client, room server and dashboard find the tenant of a host name before anyone signs in,
// and they may send an old token with it. So a find for one exact host name is answered
// for every caller, token or not, with only the row's id, host name and tenant. Any other
// find, and every get, needs a valid token and is then limited to the caller's tenant;
// without one the list of all tenants' host names would be open to anyone.
const publicLookupKeys = [ 'fqdn', '$limit' ];

export const isPublicLookup = (query: unknown): query is { fqdn: string } => {
	if (!query || typeof query !== 'object' || Array.isArray(query)) return false;

	const { fqdn } = query as Record<string, unknown>;

	return typeof fqdn === 'string' && fqdn.length > 0 &&
		Object.keys(query).every((key) => publicLookupKeys.includes(key));
};

const lookupOrAuthenticate = async (context: HookContext, next: NextFunction) => {
	if (context.params.provider && context.method === 'find' && isPublicLookup(context.params.query)) {
		// Built anew, so nothing else the caller sent reaches the database.
		context.params.query = { fqdn: context.params.query.fqdn, $limit: 1, $select: [ 'id', 'fqdn', 'tenantId' ] };
		context.params.publicLookup = true;

		return next();
	}

	return authenticate('jwt')(context, next);
};

// A configure function that registers the service and its hooks via `app.configure`
export const tenantFqdn = (app: Application) => {
	// Register our service on the Feathers application
	app.use(tenantFqdnPath, new TenantFqdnService(getOptions(app)), {
		// A list of all methods this service exposes externally
		methods: tenantFqdnMethods,
		// You can add additional custom events to be sent to clients here
		events: []
	});
	// Initialize hooks
	app.service(tenantFqdnPath).hooks({
		around: {
			all: [
				schemaHooks.resolveExternal(tenantFqdnExternalResolver),
				schemaHooks.resolveResult(tenantFqdnResolver)
			],
			find: [ lookupOrAuthenticate ],
			get: [ authenticate('jwt') ],
			create: [ authenticate('jwt') ],
			patch: [ authenticate('jwt') ],
			remove: [ authenticate('jwt') ]
		},
		before: {
			all: [
				schemaHooks.validateQuery(tenantFqdnQueryValidator),
				iff((context: HookContext) => !context.params.publicLookup && notSuperAdmin()(context),
					schemaHooks.resolveQuery(tenantFqdnUserQueryResolver)
				).else(schemaHooks.resolveQuery(tenantFqdnQueryResolver))
			],
			find: [],
			get: [],
			create: [
				// A host name decides which tenant a visitor of it gets, whose sign-in and
				// whose invitation links. Nothing proves a tenant owns a name, so only a super
				// admin adds one; a tenant admin could otherwise take the deployment's own.
				iff(notSuperAdmin(), () => {
					throw new Forbidden('Only a super admin can add a host name to a tenant');
				}),
				schemaHooks.validateData(tenantFqdnDataValidator),
				schemaHooks.resolveData(tenantFqdnDataResolver)
			],
			patch: [
				// context.id is the FQDN row here, not a tenant, so the row's own tenant
				// is what the caller has to belong to.
				iff(notSuperAdmin(), isTenantAdmin),
				iff(notSuperAdmin(), notInSameTenantByContextId),
				schemaHooks.validateData(tenantFqdnPatchValidator),
				// the row may not be moved to another tenant, nor renamed to another host
				iff(notSuperAdmin(), pinTenantToCaller),
				iff(notSuperAdmin(), preventChanges(true, 'fqdn')),
				schemaHooks.resolveData(tenantFqdnPatchResolver)
			],
			remove: [ 
				// check tenant id as well
				iff(notSuperAdmin(), isTenantAdmin),
				iff(notSuperAdmin(), notInSameTenantByContextId)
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
	[tenantFqdnPath]: TenantFqdnService
	}
}
