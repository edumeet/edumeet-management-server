// For more information about this file see https://dove.feathersjs.com/guides/cli/application.html
import { feathers } from '@feathersjs/feathers';
import configuration from '@feathersjs/configuration';
import { koa, rest, bodyParser, parseAuthentication, cors, serveStatic } from '@feathersjs/koa';
import socketio from '@feathersjs/socketio';

import type { Application, HookContext, NextFunction } from './declarations';
import { configurationValidator } from './configuration';
import { logError } from './hooks/log-error';
import { plainErrors } from './hooks/plainErrors';
import { postgresql } from './postgresql';
import { authentication } from './authentication';
import { services } from './services/index';
import { channels } from './channels';
import { authCallback } from './authCallback';
import { errorHandler } from './errorHandler';
import { dynamicOAuthSetup } from './hooks/dynamicOAuth';
import { authLogout } from './authLogout';
import { authLogoutClose } from './authLogoutClose';
import { startInviteWorkers, stopInviteWorkers } from './invites/registry';
import { startAttendanceCleanup, stopAttendanceCleanup } from './services/attendanceLists/cleanup';
// import { setDebug } from '@feathersjs/commons';
 
// setDebug(() => console.log);

const app: Application = koa(feathers());

// Load our app configuration (see config/ folder)
app.configure(configuration(configurationValidator));

// Set up Koa middleware
app.use(cors());
app.use(serveStatic(app.get('public')));
app.use(authCallback());
app.use(authLogout());
app.use(authLogoutClose());
app.use(errorHandler());
app.use(parseAuthentication());
app.use(bodyParser());

// Configure services and transports
// The client's TCP address, which Feathers does not put into params. The login throttle
// counts failures per address (hooks/loginThrottle.ts); without it every client shared one.
app.use(async (ctx, next) => {
	ctx.feathers = { ...ctx.feathers, ip: ctx.req.socket.remoteAddress } as typeof ctx.feathers;
	await next();
});
app.configure(rest());
app.configure(socketio({ cors: { origin: app.get('origins') } }, (io) => {
	io.use((socket, next) => {
		(socket as unknown as { feathers: Record<string, unknown> }).feathers.ip = socket.handshake.address;
		next();
	});
}));
app.configure(channels);
app.configure(postgresql);
app.configure(authentication);
app.configure(services);

// Register hooks that run on all service methods
app.hooks({ around: { all: [ plainErrors, logError ] } });
// Register application setup and teardown hooks here

app.hooks({
	setup: [
		dynamicOAuthSetup,
		async (context: HookContext, next: NextFunction) => {
			await startInviteWorkers(context.app);
			startAttendanceCleanup(context.app);
			await next();
		}
	],
	teardown: [
		async (_context: HookContext, next: NextFunction) => {
			stopInviteWorkers();
			stopAttendanceCleanup();
			await next();
		}
	]
});

export { app };
