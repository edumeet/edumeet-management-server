import { authenticate } from '@feathersjs/authentication';
import type { Params } from '@feathersjs/feathers';
import { iff } from 'feathers-hooks-common';

import { Type } from '@feathersjs/typebox';
import type { Static } from '@feathersjs/typebox';

import type { Application } from '../../declarations';
import { isTenantAdmin } from '../../hooks/isTenantAdmin';
import { notSuperAdmin } from '../../hooks/notSuperAdmin';

export const inviteServerStatusPath = 'invite-server-status';
export const inviteServerStatusMethods = [ 'find' ] as const;

// Read-only flag the client uses to warn admins when the deployment is missing the
// server-side invite secrets. Booleans only — the secrets themselves are never exposed.
// Only encryptionKey decides `configured`: rsvpTokenSecret feeds a token nothing verifies
// yet, so its absence must not read as "invites will not work".
export const inviteServerStatusSchema = Type.Object(
	{
		encryptionKey: Type.Boolean({ description: '`invites.encryptionKey` is set in the server configuration. Without it invitations are off: no mail is sent and no replies are read.' }),
		rsvpTokenSecret: Type.Boolean({ description: '`invites.rsvpTokenSecret` is set in the server configuration. Not needed yet.' }),
		configured: Type.Boolean({ description: 'Invitations can work: the same as `encryptionKey`.' })
	},
	{ $id: 'InviteServerStatus', additionalProperties: false }
);
export type InviteServerStatus = Static<typeof inviteServerStatusSchema>

declare module '../../declarations' {
	interface ServiceTypes {
		// eslint-disable-next-line no-unused-vars
		[inviteServerStatusPath]: { find(_params?: Params): Promise<InviteServerStatus> };
	}
}

export const inviteServerStatus = (app: Application) => {
	app.use(inviteServerStatusPath, {
		async find(): Promise<InviteServerStatus> {
			const invites = app.get('invites');
			const encryptionKey = Boolean(invites?.encryptionKey);
			const rsvpTokenSecret = Boolean(invites?.rsvpTokenSecret);

			return { encryptionKey, rsvpTokenSecret, configured: encryptionKey };
		}
	}, { methods: [ ...inviteServerStatusMethods ], events: [] });

	app.service(inviteServerStatusPath).hooks({
		around: {
			all: [ authenticate('jwt') ]
		},
		before: {
			all: [ iff(notSuperAdmin(), isTenantAdmin) ]
		}
	});
};
