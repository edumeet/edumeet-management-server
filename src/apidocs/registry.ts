// The services in the API reference. Add a service here once it has a <service>.docs.ts;
// test/apidocs.test.ts lists the registered services that are not documented yet.
import type { TObject } from '@feathersjs/typebox';

import type { ServiceDoc } from './types';
import { roomDocs } from '../services/rooms/rooms.docs';
import { tenantOAuthDocs } from '../services/tenantOAuths/tenantOAuths.docs';
import { tenantDocs } from '../services/tenants/tenants.docs';
import { defaultDocs } from '../services/defaults/defaults.docs';
import { tenantFqdnDocs } from '../services/tenantFQDNs/tenantFQDNs.docs';
import { roomOwnerSchema } from '../services/roomOwners/roomOwners.schema';
import { roomGroupRoleSchema } from '../services/roomGroupRoles/roomGroupRoles.schema';
import { roomUserRoleSchema } from '../services/roomUserRoles/roomUserRoles.schema';
import { roleSchema } from '../services/roles/roles.schema';
import { permissionSchema } from '../services/permissions/permissions.schema';

export const documentedServices: ServiceDoc[] = [
	tenantDocs,
	tenantFqdnDocs,
	defaultDocs,
	roomDocs,
	tenantOAuthDocs
];

// Schemas the documented ones refer to with Type.Ref, until their own services are documented.
export const referencedSchemas: TObject[] = [
	roomOwnerSchema,
	roomGroupRoleSchema,
	roomUserRoleSchema,
	roleSchema,
	permissionSchema
];
