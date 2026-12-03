import { BadRequest, Forbidden } from '@feathersjs/errors';
import { HookContext } from '../declarations';

// Make a feathers hook that checks if the user is the owner or admin of the tenant.
// It does this by checking the tenantOwners and tenantAdmins services for a record with the tenantId and userId.
// If the user is the owner, the hook returns the context.
// If the user is not the owner, the hook throws a Forbidden error.

export const isInSameTenantAndTenantOwnerOrAdmin = async (context: HookContext): Promise<void> => {
	// We only care about external calls
	if (!context.params.provider) return;

	let tenantId: string | undefined;

	if (context.id)
		tenantId = String(context.id);

	if (!tenantId)
		throw new BadRequest('No tenantId provided');

	// If the user is not the owner of the tenant, throw an error.
	const o = await context.app.service('tenantOwners').find({
		query: {
			tenantId: parseInt(tenantId),
			userId: context.params.user.id
		}
	});

	// If the user is not the admin of the tenant, throw an error.
	const a = await context.app.service('tenantAdmins').find({
		query: {
			tenantId: parseInt(tenantId),
			userId: context.params.user.id
		}
	});

	if (o.total === 0 && a.total === 0)
		throw new Forbidden('You are not an owner or admin of this tenant');
};