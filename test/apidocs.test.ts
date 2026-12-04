import assert from 'assert';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { getServiceOptions } from '@feathersjs/feathers';

import { app } from '../src/app';
import { documentedServices } from '../src/apidocs/registry';
import { buildOpenApi, docProblems, hiddenFields } from '../src/apidocs/openapi';
import { API_DOCS_DIR, generateApiDocs } from '../src/scripts/apidocs';

// Services that are reachable from outside but not in the API reference yet. Remove a service
// from this list when it gets a <service>.docs.ts; the list may only shrink.
const NOT_DOCUMENTED_YET = [
	'bot-providers',
	'invite-tests',
	'tenantBotCredentials',
	'tenantInviteConfigs'
];

const externalMethods = (path: string): string[] => {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const options = getServiceOptions((app as any).services[path]);

	return [ ...(options?.methods ?? []) ].sort();
};

describe('API reference (docs/api)', () => {
	it('is up to date: run `npm run docs:api` and commit docs/api when this fails', async () => {
		const { json, html } = await generateApiDocs();

		assert.strictEqual(readFileSync(resolve(API_DOCS_DIR, 'openapi.json'), 'utf8'), json, 'docs/api/openapi.json is stale');
		assert.strictEqual(readFileSync(resolve(API_DOCS_DIR, 'index.html'), 'utf8'), html, 'docs/api/index.html is stale');
	});

	it('documents every service that is reachable from outside, or lists it as not documented yet', () => {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		const external = Object.keys((app as any).services).filter((path) => externalMethods(path).length > 0);
		const documented = documentedServices.map((doc) => doc.path);

		const missing = external.filter((path) => !documented.includes(path) && !NOT_DOCUMENTED_YET.includes(path));
		const listedButDone = NOT_DOCUMENTED_YET.filter((path) => documented.includes(path));
		const listedButGone = NOT_DOCUMENTED_YET.filter((path) => !external.includes(path));

		assert.deepStrictEqual(missing, [], 'new services need a <service>.docs.ts (or, for now, an entry in NOT_DOCUMENTED_YET)');
		assert.deepStrictEqual(listedButDone, [], 'remove documented services from NOT_DOCUMENTED_YET');
		assert.deepStrictEqual(listedButGone, [], 'remove services that no longer exist from NOT_DOCUMENTED_YET');
	});

	for (const doc of documentedServices) {
		it(`${doc.path}: documents exactly the methods the service exposes`, () => {
			assert.deepStrictEqual([ ...doc.methods ].sort(), externalMethods(doc.path));
		});
	}

	it('leaves out of the responses what the external resolvers never send', async () => {
		const tenantOAuths = documentedServices.find((doc) => doc.path === 'tenantOAuths');
		const rooms = documentedServices.find((doc) => doc.path === 'rooms');

		assert.deepStrictEqual(await hiddenFields(tenantOAuths!), [ 'key', 'secret' ]);
		assert.deepStrictEqual(await hiddenFields(rooms!), []);
	});

	it('keeps a field the resolver drops only for some values, given a sample with a usable value', async () => {
		const meetings = documentedServices.find((doc) => doc.path === 'meetings')!;

		assert.deepStrictEqual(await hiddenFields(meetings), [ 'lastActiveAt' ]);
		assert.deepStrictEqual(await hiddenFields({ ...meetings, resolverSample: undefined }), [ 'rrule', 'lastActiveAt' ]);
	});

	it('needs its own response for every method of a service that has no result schema', () => {
		const activity = documentedServices.find((doc) => doc.path === 'meeting-activity')!;
		const withoutResponse = { ...activity, methodDocs: { create: { ...activity.methodDocs.create!, response: undefined } } };

		assert.deepStrictEqual(docProblems(activity), []);
		assert.deepStrictEqual(docProblems(withoutResponse), [ 'meeting-activity.create has no response: the service has no result schema' ]);
	});

	describe('services that are not tables', () => {
		const byPath = (path: string) => documentedServices.find((doc) => doc.path === path)!;
		const build = (services = documentedServices) => buildOpenApi({ intro: '', version: 'test', services, referenced: [] });

		it('writes path parameters as {name} and needs a description for each', async () => {
			const oauth = byPath('oauth/:provider');
			const spec = await build();
			const start = spec.paths['/oauth/{provider}'].get;

			assert.ok(!('/oauth/:provider' in spec.paths));
			assert.deepStrictEqual(start.parameters[0], { name: 'provider', in: 'path', required: true, description: oauth.pathParameters!.provider, schema: { type: 'string' } });
			assert.ok(spec.paths['/oauth/{provider}/callback'].post);
			assert.deepStrictEqual(spec.paths['/oauth/{provider}/{id}'].get.parameters[1].schema, { type: 'string' });
			assert.deepStrictEqual(docProblems({ ...oauth, pathParameters: undefined }), [ 'oauth/:provider: path parameter :provider has no description' ]);
		});

		it('marks the query fields that the query schema requires, and only those', async () => {
			const spec = await build();
			const required = (path: string) => (spec.paths[path].get.parameters as Array<{ name: string, in: string, required: boolean }>)
				.filter((param) => param.in === 'query' && param.required)
				.map((param) => param.name);

			assert.deepStrictEqual(required('/oauth/{provider}'), [ 'tenantId', 'origin' ]);
			assert.deepStrictEqual(required('/rules'), []);
		});

		it('documents a remove without an id, and a create without a body', async () => {
			const spec = await build();

			assert.ok(spec.paths['/authentication'].delete);
			assert.ok(!('/authentication/{id}' in spec.paths));
			assert.strictEqual(spec.paths['/token-refresh'].post.requestBody, undefined);

			const refresh = byPath('token-refresh');

			assert.deepStrictEqual(docProblems({ ...refresh, methodDocs: { create: { ...refresh.methodDocs.create!, noBody: undefined } } }), [ 'token-refresh: create has no body schema' ]);
			assert.deepStrictEqual(docProblems({ ...refresh, methodDocs: { find: { ...refresh.methodDocs.create!, withoutId: true } } }), [
				'token-refresh.create has no documentation',
				'token-refresh.find is documented but not exposed',
				'token-refresh: create has no body schema',
				'token-refresh.find: withoutId is only for remove',
				'token-refresh.find: noBody is only for create'
			]);
		});

		it('gives a redirect its Location header, and a list its array', async () => {
			const verify = byPath('bot-verify');
			const asList = { ...verify, methodDocs: { create: { ...verify.methodDocs.create!, response: { ...verify.methodDocs.create!.response!, list: true as const } } } };
			const spec = await build([ byPath('oauth/:provider'), asList ]);

			assert.strictEqual(spec.paths['/oauth/{provider}'].get.responses['303'].headers.Location.schema.type, 'string');
			assert.strictEqual(spec.paths['/oauth/{provider}'].get.responses['303'].content, undefined);
			assert.deepStrictEqual(spec.paths['/bot-verify'].post.responses['201'].content['application/json'].schema, { type: 'array', items: { $ref: '#/components/schemas/BotVerdict' } });
		});
	});

	// The reference says a request needs an access token unless the method's access table has a
	// row for callers without sign-in (docs/api/intro.md).
	for (const doc of documentedServices) {
		it(`${doc.path}: refuses without an access token (401) every method not documented as open`, async () => {
			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			const service = app.service(doc.path as any) as any;
			const params = { provider: 'rest', headers: {}, query: {} };
			const calls: Record<string, () => Promise<unknown>> = {
				find: () => service.find(params),
				get: () => service.get(1, params),
				create: () => service.create({}, params),
				update: () => service.update(1, {}, params),
				patch: () => service.patch(1, {}, params),
				remove: () => service.remove(1, params)
			};

			for (const method of doc.methods.filter((m) => !doc.methodDocs[m]?.anonymous)) {
				await assert.rejects(calls[method](), (error: { code?: number }) => error.code === 401, `${doc.path}.${method}`);
			}
		});
	}
});
