import { BadRequest, NotAuthenticated } from '@feathersjs/errors';
import { HookContext } from '../declarations';

// The locks are the super administrator's: a tenant admin may change what is not locked, never
// whether it is, or a mandate set for the tenant would be one request away from withdrawn.
export const stripLocks = (context: HookContext): void => {
	for (const key of Object.keys(context.data ?? {})) {
		if (key.endsWith('Lock')) delete context.data[key];
	}
};

export const tenantDefault = async (context: HookContext): Promise<void> => {
	// If the user is not logged in, throw an error.
	if (context.params.provider && !context.params.user)
		throw new NotAuthenticated('You are not logged in');

	const originalid = context.id;
	const defaultsService = context.app.service('defaults');

	// user is tenant admin, but if parameter is locked by the super administrator we ignore the changes
	if (originalid) {
		const item = await defaultsService.get(originalid);

		// numberLimit is super-admin only — tenant admins cannot change the tenant-wide room cap
		delete context.data['numberLimit'];

		// tenant admins cannot move their default to another tenant — the row's
		// tenant is fixed at creation, so never let a patched tenantId through
		delete context.data['tenantId'];

		stripLocks(context);

		// Once set, only a super admin changes it. The bigint reads back as a string on PostgreSQL
		// and as a number on MySQL, so it is kept whatever its type, 0 included.
		if (item['managerManagedRoomNumberLimit'] != null) {
			context.data['managerManagedRoomNumberLimit'] = parseInt(String(item['managerManagedRoomNumberLimit']));
		}
		if (context.data['managerManagedRoomNumberLimit']==null) {
			delete context.data['managerManagedRoomNumberLimit'];
		}

		// These values come straight from the DB. On MySQL a boolean column is a
		// TINYINT(1) that reads back as 0/1, which would fail the strict boolean
		// schema, so coerce with Boolean() (a no-op on Postgres' native boolean).
		if (item['disableUnmanagedLock']) {
			context.data['disableUnmanaged'] = Boolean(item['disableUnmanaged']);
		}
		if (item['endToEndEncryptionLock']) {
			context.data['endToEndEncryption'] = Boolean(item['endToEndEncryption']);
		}
		if (item['lockedLock']) {
			context.data['lockedUnmanaged'] = Boolean(item['lockedUnmanaged']);
		}
		if (item['raiseHandEnabledLock']) {
			context.data['raiseHandEnabledUnmanaged'] = Boolean(item['raiseHandEnabledUnmanaged']);
		}
		if (item['reactionsEnabledLock']) {
			context.data['reactionsEnabledUnmanaged'] = Boolean(item['reactionsEnabledUnmanaged']);
		}
		if (item['localRecordingEnabledLock']) {
			context.data['localRecordingEnabledUnmanaged'] = Boolean(item['localRecordingEnabledUnmanaged']);
		}
		if (item['chatEnabledLock']) {
			context.data['chatEnabledUnmanaged'] = Boolean(item['chatEnabledUnmanaged']);
		}
		if (item['breakoutsEnabledLock']) {
			context.data['breakoutsEnabledUnmanaged'] = Boolean(item['breakoutsEnabledUnmanaged']);
		}
		if (item['filesharingEnabledLock']) {
			context.data['filesharingEnabledUnmanaged'] = Boolean(item['filesharingEnabledUnmanaged']);
		}
		if (item['maxMeetingMinutesLock']) {
			context.data['maxMeetingMinutesUnmanaged'] = item['maxMeetingMinutesUnmanaged'] ?? null;
		}
		if (item['attendanceDaysLock']) {
			context.data['attendanceDays'] = item['attendanceDays'] ?? null;
		}
		
	}

};

// A tenant's defaults stay with the tenant they were created for. The admin UI sends the
// entry's tenantId back with every change, so the same value passes; another one is refused
// instead of moving the entry, which took the defaults from one tenant and gave them to another,
// or failed in the database when the other tenant had an entry of its own.
export const tenantIdUnchanged = async (context: HookContext): Promise<void> => {
	const data = context.data as Record<string, unknown> | undefined;

	if (!data || !('tenantId' in data) || context.id === null || context.id === undefined) return;

	const sent = parseInt(String(data.tenantId), 10);

	// not a number: normalizeDefaults drops it
	if (!Number.isFinite(sent)) return;

	const item = await context.app.service('defaults').get(context.id);

	if (sent !== Number(item.tenantId))
		throw new BadRequest('The defaults of a tenant cannot be moved to another tenant');
};

// After the fields a tenant admin may not change are taken out, nothing may be left to write.
// The database refuses an empty update, so answer with the entry as it is.
export const emptyPatchKeepsEntry = async (context: HookContext): Promise<void> => {
	if (context.id === null || context.id === undefined) return;
	if (Object.keys(context.data ?? {}).length > 0) return;

	context.result = await context.app.service('defaults')._get(context.id);
};
