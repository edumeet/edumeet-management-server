import { GeneralError } from '@feathersjs/errors';
import type { HookContext, NextFunction } from '../declarations';

// socket.io sends an error that is not a Feathers error field by field: for a database driver's
// error that is the query with its values, the key detail and the stack. Feathers errors are
// told by their type and not with instanceof, because more than one copy of @feathersjs/errors
// is installed. Goes around logError, so the log keeps the original.
export const plainErrors = async (context: HookContext, next: NextFunction) => {
	try {
		await next();
	} catch (error) {
		if (!context.params?.provider || (error as { type?: unknown } | undefined)?.type === 'FeathersError') throw error;

		throw new GeneralError(error instanceof Error ? error.message : String(error));
	}
};
