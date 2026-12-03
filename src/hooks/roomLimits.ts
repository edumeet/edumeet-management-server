import { Forbidden } from '@feathersjs/errors';
import type { Knex } from 'knex';
import type { HookContext } from '../declarations';

interface TenantRoomLimits {
	numberLimit?: unknown;
	userManagedRoomNumberLimit?: unknown;
	managerManagedRoomNumberLimit?: unknown;
}

// No value means no limit. 0 is a limit too: no rooms (with a user limit of 0, only the tenant's
// managers can create rooms). PostgreSQL returns the bigint as a string, so "0" is a limit.
const limitOf = (value: unknown): number | undefined => {
	if (value === null || value === undefined || value === '') return undefined;

	const limit = Number(value);

	return Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : undefined;
};

const countRooms = async (db: Knex, where: Record<string, number>): Promise<number> => {
	const [ { total } ] = await db('rooms').where(where)
		.count({ total: '*' });

	return Number(total);
};

/**
 * The room limits of the caller's tenant (its `defaults` row, one per tenant), for a room
 * created by someone who is not a super admin:
 * - the tenant: `numberLimit` rooms in all
 * - a tenant admin or owner: `managerManagedRoomNumberLimit` rooms created by them
 * - any other user: `userManagedRoomNumberLimit` rooms created by them
 *
 * With a limit of N, the create that would make room N + 1 is refused.
 *
 * Runs in the create's transaction (transaction.start() before it). The tenant's defaults row
 * is locked until the create commits or rolls back, so creates that arrive together count one
 * after the other. Every query goes through the transaction: one that took another connection
 * from the pool could wait for a connection held by a create waiting for this lock.
 */
export const roomLimits = async (context: HookContext): Promise<HookContext> => {
	const user = context.params.user;
	const tenantId = Number(user?.tenantId);
	const userId = Number(user?.id);

	if (!tenantId || !userId) return context;

	const db: Knex = (context.params as { transaction?: { trx?: Knex } }).transaction?.trx ?? context.app.get('postgresqlClient');

	// A locking read first: MySQL takes a transaction's snapshot at its first plain read, and
	// the counts below must see what the creates before this one have written.
	const limits: TenantRoomLimits | undefined = await db('defaults').where({ tenantId })
		.forUpdate()
		.first('numberLimit', 'userManagedRoomNumberLimit', 'managerManagedRoomNumberLimit');

	if (!limits) return context;

	const manager = Boolean(user.tenantAdmin || user.tenantOwner);
	const ownLimit = limitOf(manager ? limits.managerManagedRoomNumberLimit : limits.userManagedRoomNumberLimit);

	if (ownLimit !== undefined && await countRooms(db, { creatorId: userId }) >= ownLimit)
		throw new Forbidden('Room limit reached! (for this user)');

	const tenantLimit = limitOf(limits.numberLimit);

	if (tenantLimit !== undefined && await countRooms(db, { tenantId }) >= tenantLimit)
		throw new Forbidden('Room limit reached!');

	return context;
};
