// The services in the API reference. Add a service here once it has a <service>.docs.ts;
// test/apidocs.test.ts lists the registered services that are not documented yet.
import type { TObject } from '@feathersjs/typebox';

import type { RouteGroup, ServiceDoc } from './types';
import { roomDocs } from '../services/rooms/rooms.docs';
import { tenantOAuthDocs } from '../services/tenantOAuths/tenantOAuths.docs';
import { tenantDocs } from '../services/tenants/tenants.docs';
import { defaultDocs } from '../services/defaults/defaults.docs';
import { tenantFqdnDocs } from '../services/tenantFQDNs/tenantFQDNs.docs';
import { userDocs } from '../services/users/users.docs';
import { tenantAdminDocs } from '../services/tenantAdmins/tenantAdmins.docs';
import { tenantOwnerDocs } from '../services/tenantOwners/tenantOwners.docs';
import { roleDocs } from '../services/roles/roles.docs';
import { permissionDocs } from '../services/permissions/permissions.docs';
import { rolePermissionDocs } from '../services/rolePermissions/rolePermissions.docs';
import { groupDocs } from '../services/groups/groups.docs';
import { groupUserDocs } from '../services/groupUsers/groupUsers.docs';
import { roomOwnerDocs } from '../services/roomOwners/roomOwners.docs';
import { roomUserRoleDocs } from '../services/roomUserRoles/roomUserRoles.docs';
import { roomGroupRoleDocs } from '../services/roomGroupRoles/roomGroupRoles.docs';
import { resolvedUserDocs } from '../services/resolvedUsers/resolvedUsers.docs';
import { meetingDocs } from '../services/meetings/meetings.docs';
import { meetingAttendeeDocs } from '../services/meetingAttendees/meetingAttendees.docs';
import { meetingOccurrenceRsvpDocs } from '../services/meetingOccurrenceRsvps/meetingOccurrenceRsvps.docs';
import { meetingActivityDocs } from '../services/meetingActivity/meetingActivity.docs';
import { attendanceListDocs } from '../services/attendanceLists/attendanceLists.docs';
import { attendanceReportDocs } from '../services/attendanceReports/attendanceReports.docs';
import { inviteServerStatusDocs } from '../services/inviteServerStatus/inviteServerStatus.docs';
import { ruleDocs } from '../services/rules/rules.docs';
import { botVerifyDocs } from '../services/botVerify/botVerify.docs';
import { authenticationDocs, tokenRefreshDocs } from '../auth/authentication.docs';
import { oauthDocs, oauthCallbackDocs } from '../auth/oauth.docs';
import { pageRoutes } from '../auth/pages.docs';

export const documentedServices: ServiceDoc[] = [
	authenticationDocs,
	tokenRefreshDocs,
	oauthDocs,
	oauthCallbackDocs,
	tenantDocs,
	tenantFqdnDocs,
	defaultDocs,
	roomDocs,
	roomOwnerDocs,
	roomUserRoleDocs,
	roomGroupRoleDocs,
	userDocs,
	resolvedUserDocs,
	tenantAdminDocs,
	tenantOwnerDocs,
	roleDocs,
	permissionDocs,
	rolePermissionDocs,
	groupDocs,
	groupUserDocs,
	meetingDocs,
	meetingAttendeeDocs,
	meetingOccurrenceRsvpDocs,
	meetingActivityDocs,
	attendanceListDocs,
	attendanceReportDocs,
	inviteServerStatusDocs,
	tenantOAuthDocs,
	ruleDocs,
	botVerifyDocs
];

// The plain pages (Koa routes, not services) in the API reference.
export const documentedRoutes: RouteGroup[] = [ pageRoutes ];

// Schemas the documented ones refer to with Type.Ref, until their own services are documented.
export const referencedSchemas: TObject[] = [];
