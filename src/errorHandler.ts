import { NotFound } from '@feathersjs/errors';
import type { FeathersKoaContext } from '@feathersjs/koa';

// The error handler of @feathersjs/koa, except that a Feathers error is told by its type and
// not with instanceof. More than one copy of @feathersjs/errors is installed (feathers-hooks-common
// brings its own), and the koa handler answered an error of another copy with status 500
// whatever its code. A code outside 400 to 599 also becomes 500.
export const errorHandler = () => async (ctx: FeathersKoaContext, next: () => Promise<unknown>) => {
	try {
		await next();

		if (ctx.body === undefined) throw new NotFound(`Path ${ctx.path} not found`);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} catch (error: any) {
		const code = error?.type === 'FeathersError' ? error.code : undefined;

		ctx.response.status = Number.isInteger(code) && code >= 400 && code <= 599 ? code : 500;
		ctx.body = typeof error?.toJSON === 'function' ? error.toJSON() : { message: error?.message };
	}
};
