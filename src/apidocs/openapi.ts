// Builds the OpenAPI 3.1 description of the REST API from the services' TypeBox schemas and
// their <service>.docs.ts files. Run `npm run docs:api` to write docs/api/; see docs/api/README.md.
import type { TObject, TSchema } from '@feathersjs/typebox';

import { callerTitles, type BodyVariant, type Caller, type MethodDoc, type RouteDoc, type RouteGroup, type ServiceDoc, type ServiceMethod } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export interface BuildOptions {

	/** Markdown introduction for the whole API (docs/api/intro.md). */
	intro: string;
	version: string;
	services: ServiceDoc[];

	/** Pages outside the API's /mgmt prefix (sign-in and sign-out). */
	routes?: RouteGroup[];

	/** Schemas that are only referenced (Type.Ref) from the documented ones. */
	referenced: TObject[];
}

const callers = Object.keys(callerTitles) as Caller[];

/** Plain JSON: drops TypeBox's symbol keys and copies, so nothing shared gets changed. */
const plain = (schema: TSchema): Json => JSON.parse(JSON.stringify(schema));

const ref = (id: string) => ({ $ref: `#/components/schemas/${id}` });

/**
 * TypeBox writes Type.Ref as { $ref: '<$id>' }; OpenAPI wants a JSON pointer. A schema written out
 * inside another one with its own $id (defaults.defaultRole is a Role) becomes a reference to that
 * component too, so the reference holds each shape once; registry.ts must list the component.
 */
const nestedCopies: Array<{ id: string, shape: Json }> = [];

const rewriteRefs = (node: Json, nested = false): Json => {
	if (Array.isArray(node)) return node.map((item) => rewriteRefs(item, true));
	if (!node || typeof node !== 'object') return node;
	if (nested && typeof node.$id === 'string') {
		const { $id, description, ...shape } = node;

		nestedCopies.push({ id: $id, shape: rewriteRefs(shape) });

		return { ...(description ? { description } : {}), ...ref($id) };
	}

	const out: Json = {};

	for (const [ key, value ] of Object.entries(node)) {
		if (key === '$ref' && typeof value === 'string' && !value.startsWith('#')) Object.assign(out, ref(value));
		else out[key] = rewriteRefs(value, true);
	}

	return out;
};

/** A component: the schema without its $id (the component name says it) and with pointer refs. */
const component = (schema: TSchema): Json => {
	// eslint-disable-next-line no-unused-vars, @typescript-eslint/no-unused-vars
	const { $id: _id, ...rest } = plain(schema);

	return rewriteRefs(rest);
};

const refsIn = (node: Json, found = new Set<string>()): Set<string> => {
	if (Array.isArray(node)) node.forEach((item) => refsIn(item, found));
	else if (node && typeof node === 'object') {
		for (const [ key, value ] of Object.entries(node)) {
			if (key === '$ref' && typeof value === 'string') found.add(value.replace('#/components/schemas/', ''));
			else refsIn(value, found);
		}
	}

	return found;
};

/** A sample value of the type of a property, for running the external resolver. */
const sampleValue = (schema: Json): unknown => {
	const type = schema.type ?? schema.anyOf?.[0]?.type;

	if (schema.enum) return schema.enum[0];
	switch (type) {
		case 'integer':
		case 'number': return 1;
		case 'boolean': return true;
		case 'array': return [];
		case 'object': return {};
		default: return schema.$ref ? {} : 'x';
	}
};

/**
 * The fields the external resolver never sends to clients: those it leaves out even when they
 * have a value. Runs the resolver on a sample record without a request context; a resolver that
 * needs one throws, and then its service cannot be documented this way yet.
 */
export const hiddenFields = async (doc: ServiceDoc): Promise<string[]> => {
	if (!doc.externalResolver || !doc.schemas.result) return [];

	const properties = plain(doc.schemas.result).properties as Record<string, Json>;
	const sample = {
		...Object.fromEntries(Object.entries(properties).map(([ key, schema ]) => [ key, sampleValue(schema) ])),
		...doc.resolverSample
	};
	const resolved = await doc.externalResolver.resolve(sample as never, {} as never) as Record<string, unknown>;

	return Object.keys(properties).filter((key) => resolved[key] === undefined);
};

const responseSchemaName = (doc: ServiceDoc) => plain(doc.schemas.result as TObject).$id as string;

/** The result schema as clients receive it. */
const responseComponent = (doc: ServiceDoc, hidden: string[]): Json => {
	const schema = component(doc.schemas.result as TObject);

	for (const key of hidden) delete schema.properties[key];
	if (schema.required) schema.required = schema.required.filter((key: string) => !hidden.includes(key));

	return schema;
};

const errorSchema = {
	type: 'object',
	description: 'A Feathers error. Plain errors thrown by hooks come back with only `message`.',
	properties: {
		name: { type: 'string', examples: [ 'BadRequest' ] },
		message: { type: 'string' },
		code: { type: 'integer', examples: [ 400 ] },
		className: { type: 'string', examples: [ 'bad-request' ] },
		data: { description: 'Details, for example the validation errors.' },
		errors: { description: 'Details, for example the validation errors.' }
	},
	required: [ 'message' ]
};

const pageOf = (name: string) => ({
	type: 'object',
	description: 'One page of results. `$limit` and `$skip` choose the page.',
	properties: {
		total: { type: 'integer', description: 'Number of all matching entries.' },
		limit: { type: 'integer' },
		skip: { type: 'integer' },
		data: { type: 'array', items: ref(name) }
	},
	required: [ 'total', 'limit', 'skip', 'data' ]
});

/** Query parameters for find, from the query schema's top-level properties. */
const queryParameters = (doc: ServiceDoc): Json[] => {
	if (!doc.schemas.query) return [];

	const query = plain(doc.schemas.query);
	const properties = query.properties as Record<string, Json>;
	// A filter query has no required fields; a query that is a request's input can (oauth/:provider).
	const required = (query.required ?? []) as string[];
	const params: Json[] = [];

	for (const [ name, schema ] of Object.entries(properties)) {
		if (name === '$and' || name === '$or') continue;

		const isObject = schema.type === 'object' || schema.anyOf?.some((s: Json) => s.type === 'object');
		const param: Json = { name, in: 'query', required: required.includes(name), schema: rewriteRefs(schema) };

		if (name === '$limit') param.description = 'Page size. Default and maximum depend on the server configuration.';
		else if (name === '$skip') param.description = 'Number of entries to skip.';
		else if (name === '$sort') param.description = 'Sort order: `$sort[field]=1` ascending, `-1` descending.';
		else if (name === '$select') param.description = 'Return only these fields: `$select[]=id&$select[]=name`.';
		else if (isObject) param.description = 'A value, or operators such as `[$in][]=`, `[$ne]=`, `[$gt]=`. See "Queries".';
		if (isObject || schema.type === 'array') {
			param.style = 'deepObject';
			param.explode = true;
		}
		params.push(param);
	}

	return params;
};

const accessTable = (method: MethodDoc): string => [
	'| Caller | May |',
	'| --- | --- |',
	...(method.anonymous ? [ `| Without sign-in | ${method.anonymous} |` ] : []),
	...callers.map((caller) => `| ${callerTitles[caller]} | ${method.access[caller]} |`)
].join('\n');

const describe = (method: MethodDoc, extra?: string): string =>
	[ method.description, extra, '**Access**', accessTable(method) ].filter(Boolean).join('\n\n');

const responses = (method: MethodDoc, ok: Json): Json => {
	const out: Json = { ...ok };

	for (const error of method.errors ?? []) {
		const key = String(error.status);
		const previous = out[key]?.description;

		out[key] = {
			description: previous ? `${previous} Or: ${error.when}` : error.when,
			content: { 'application/json': { schema: ref('Error') } }
		};
	}

	return out;
};

/** The successful answer: the method's own `response`, or the given default. */
const success = (docs: MethodDoc, status: number, description: string, schema: () => Json): Json => {
	if (!docs.response) return { [status]: { description, content: { 'application/json': { schema: schema() } } } };

	const { status: own, description: text, schema: body, list, location } = docs.response;
	const bodySchema = body ? (list ? { type: 'array', items: ref(plain(body).$id) } : ref(plain(body).$id)) : undefined;

	return { [own]: {
		description: text,
		...(location ? { headers: { Location: { description: location, schema: { type: 'string' } } } } : {}),
		...(bodySchema ? { content: { 'application/json': { schema: bodySchema } } } : {})
	} };
};

/** Feathers writes path parameters as `:name`, OpenAPI as `{name}`. */
const pathNames = (path: string): string[] => [ ...path.matchAll(/:(\w+)/g) ].map((m) => m[1]);
const openApiPath = (path: string): string => `/${path.replace(/:(\w+)/g, '{$1}')}`;

const bodyVariants = (create: TObject | BodyVariant[]): BodyVariant[] =>
	(Array.isArray(create) ? create : [ { schema: create, for: '' } ]);

const operations = (doc: ServiceDoc, method: ServiceMethod, docs: MethodDoc): { path: string, verb: string, op: Json } => {
	const name = () => responseSchemaName(doc);
	const servicePath = openApiPath(doc.path);
	const pathParams = pathNames(doc.path).map((param) => ({
		name: param, in: 'path', required: true, description: doc.pathParameters?.[param], schema: { type: 'string' }
	}));
	const idParam = docs.idParameter
		? { name: 'id', in: 'path', required: true, description: docs.idParameter.description, schema: { type: docs.idParameter.type } }
		: { name: 'id', in: 'path', required: true, schema: { type: 'integer' } };
	const withId = [ ...pathParams, idParam ];
	const base = {
		tags: [ doc.title ],
		operationId: `${doc.path}.${method}`,
		summary: docs.summary,
		'x-feathers-method': method,
		'x-access': docs.anonymous ? { anonymous: docs.anonymous, ...docs.access } : docs.access,
		// Also without a token: the empty requirement makes the bearer token optional.
		...(docs.anonymous ? { security: [ {}, { bearerAuth: [] } ] } : {})
	};

	switch (method) {
		case 'find':
			return { path: servicePath,
				verb: 'get',
				op: {
					...base,
					description: describe(docs),
					parameters: [ ...pathParams, ...queryParameters(doc) ],
					responses: responses(docs, success(docs, 200, 'One page of entries.', () => pageOf(name())))
				} };
		case 'get':
			return { path: `${servicePath}/{id}`,
				verb: 'get',
				op: {
					...base, description: describe(docs), parameters: withId, responses: responses(docs, success(docs, 200, 'The entry.', () => ref(name())))
				} };
		case 'create': {
			if (docs.noBody) {
				return { path: servicePath,
					verb: 'post',
					op: {
						...base,
						description: describe(docs, `**Request body**\n\n${docs.noBody}`),
						...(pathParams.length ? { parameters: pathParams } : {}),
						responses: responses(docs, success(docs, 201, 'The new entry.', () => ref(name())))
					} };
			}

			const variants = bodyVariants(doc.schemas.create as TObject | BodyVariant[]);
			const schemas = variants.map((v) => ref(plain(v.schema).$id));
			const who = variants.length > 1
				? `**Request body**\n\n${ variants.map((v) => `- \`${plain(v.schema).$id}\`: ${v.for}`).join('\n')}`
				: undefined;

			return { path: servicePath,
				verb: 'post',
				op: {
					...base,
					description: describe(docs, who),
					...(pathParams.length ? { parameters: pathParams } : {}),
					requestBody: { required: true, content: { 'application/json': { schema: schemas.length > 1 ? { anyOf: schemas } : schemas[0] } } },
					responses: responses(docs, success(docs, 201, 'The new entry.', () => ref(name())))
				} };
		}
		case 'patch':
			return { path: `${servicePath}/{id}`,
				verb: 'patch',
				op: {
					...base,
					description: describe(docs),
					parameters: withId,
					requestBody: { required: true, content: { 'application/json': { schema: ref(plain(doc.schemas.patch as TObject).$id) } } },
					responses: responses(docs, success(docs, 200, 'The changed entry.', () => ref(name())))
				} };
		case 'remove':
			return { path: docs.withoutId ? servicePath : `${servicePath}/{id}`,
				verb: 'delete',
				op: {
					...base,
					description: describe(docs),
					...(docs.withoutId ? (pathParams.length ? { parameters: pathParams } : {}) : { parameters: withId }),
					responses: responses(docs, success(docs, 200, 'The deleted entry.', () => ref(name())))
				} };
		default:
			throw new Error(`${doc.path}: no REST mapping for method ${method}`);
	}
};

// The server serves the pages at its root. Behind edumeet-docker's proxy that is both the root of
// the host, where the server's redirects send the browser, and the API's /mgmt.
const hostRoot = [ {
	url: 'https://{host}',
	description: 'The root of the host, where the server\'s redirects send the browser: edumeet-docker passes these paths to the management server.',
	variables: { host: { default: 'edumeet.example.com' } }
}, {
	url: 'https://{host}/mgmt',
	description: 'Also under the API\'s path, like every path of the server.',
	variables: { host: { default: 'edumeet.example.com' } }
} ];

/** One page: a GET the browser opens, answered with HTML or a redirect. */
const routeOperation = (group: RouteGroup, route: RouteDoc): Json => {
	const access: MethodDoc = {
		summary: route.summary,
		anonymous: route.anonymous,
		access: Object.fromEntries(callers.map((caller) => [ caller, 'The same as without sign-in; the token is not used.' ])) as MethodDoc['access']
	};
	const query = route.query ? plain(route.query) : undefined;
	const required = (query?.required ?? []) as string[];
	const parameters = Object.entries((query?.properties ?? {}) as Record<string, Json>)
		.map(([ name, schema ]) => ({ name, in: 'query', required: required.includes(name), schema }));

	return {
		tags: [ group.title ],
		operationId: `page:${route.path}`,
		summary: route.summary,
		description: describe({ ...access, description: route.description }),
		security: [],
		...(parameters.length ? { parameters } : {}),
		responses: Object.fromEntries(route.responses.map((answer) => [ String(answer.status), {
			description: answer.description,
			...(answer.type ? { content: { [answer.type]: { schema: { type: 'string' } } } } : {}),
			...(answer.location ? { headers: { Location: { description: answer.location, schema: { type: 'string' } } } } : {})
		} ]))
	};
};

/** Problems that make a service's documentation incomplete; the build fails on any. */
export const docProblems = (doc: ServiceDoc): string[] => {
	const problems: string[] = [];

	for (const method of doc.methods) {
		const docs = doc.methodDocs[method];

		if (!docs) problems.push(`${doc.path}.${method} has no documentation`);
		else {
			for (const caller of callers) if (!docs.access[caller]) problems.push(`${doc.path}.${method} does not say what a ${callerTitles[caller]} may do`);
			if (!doc.schemas.result && !docs.response) problems.push(`${doc.path}.${method} has no response: the service has no result schema`);
		}
	}
	for (const method of Object.keys(doc.methodDocs)) {
		if (!doc.methods.includes(method as ServiceMethod)) problems.push(`${doc.path}.${method} is documented but not exposed`);
	}
	if (doc.methods.includes('create') && !doc.schemas.create && !doc.methodDocs.create?.noBody) problems.push(`${doc.path}: create has no body schema`);
	for (const param of pathNames(doc.path)) {
		if (!doc.pathParameters?.[param]) problems.push(`${doc.path}: path parameter :${param} has no description`);
	}
	for (const [ method, docs ] of Object.entries(doc.methodDocs)) {
		if (docs?.withoutId && method !== 'remove') problems.push(`${doc.path}.${method}: withoutId is only for remove`);
		if (docs?.noBody && method !== 'create') problems.push(`${doc.path}.${method}: noBody is only for create`);
	}
	if (doc.methods.includes('patch') && !doc.schemas.patch) problems.push(`${doc.path}: patch has no body schema`);

	return problems;
};

/** The services' tags, with each group of routes after the tag it names. */
const withRouteTags = (tags: Array<{ name: string, description: string }>, routes: RouteGroup[]) => {
	const out = [ ...tags ];

	for (const group of routes) {
		const at = out.findIndex((tag) => tag.name === group.after);

		if (at < 0) throw new Error(`Routes "${group.title}": no tag "${group.after}" to place them after`);
		out.splice(at + 1, 0, { name: group.title, description: group.description });
	}

	return out;
};

export const buildOpenApi = async ({ intro, version, services, referenced, routes = [] }: BuildOptions): Promise<Json> => {
	const problems = services.flatMap(docProblems);

	nestedCopies.length = 0;

	if (problems.length) throw new Error(`API documentation is incomplete:\n- ${problems.join('\n- ')}`);

	const schemas: Record<string, Json> = { Error: errorSchema };
	const paths: Record<string, Json> = {};

	const add = (schema: TSchema) => {
		const id = plain(schema).$id;

		if (!id) throw new Error(`A documented schema has no $id: ${JSON.stringify(schema).slice(0, 80)}`);
		if (!schemas[id]) schemas[id] = component(schema);
	};

	for (const doc of services) {
		if (doc.schemas.result) schemas[responseSchemaName(doc)] = responseComponent(doc, await hiddenFields(doc));
		if (doc.schemas.create) bodyVariants(doc.schemas.create).forEach((v) => add(v.schema));
		if (doc.schemas.patch) add(doc.schemas.patch);

		for (const method of doc.methods) {
			const docs = doc.methodDocs[method] as MethodDoc;
			const { path, verb, op } = operations(doc, method, docs);

			if (docs.response?.schema) add(docs.response.schema);

			paths[path] = { ...paths[path], [verb]: op };
		}
	}
	referenced.forEach(add);

	for (const group of routes) {
		for (const route of group.routes) {
			if (route.path in paths) throw new Error(`${route.path} is documented twice`);
			paths[route.path] = { servers: hostRoot, get: routeOperation(group, route) };
		}
	}

	const missing = [ ...refsIn(schemas) ].filter((id) => !schemas[id]);

	if (missing.length) throw new Error(`Referenced schemas missing from apidocs/registry.ts: ${missing.join(', ')}`);

	// A nested copy is replaced by a reference, so it has to be the same shape as the component.
	const withoutDescriptions = (node: Json): Json => JSON.parse(JSON.stringify(node, (key, value) => (key === 'description' && typeof value === 'string' ? undefined : value)));
	const differing = nestedCopies.filter(({ id, shape }) =>
		JSON.stringify(withoutDescriptions(shape)) !== JSON.stringify(withoutDescriptions(schemas[id])));

	if (differing.length) throw new Error(`Schemas written out with the $id of a different shape: ${[ ...new Set(differing.map((d) => d.id)) ].join(', ')}`);

	return {
		openapi: '3.1.0',
		info: { title: 'eduMEET management server API', version, description: intro },
		servers: [ {
			url: 'https://{host}/mgmt',
			description: 'An eduMEET installation (edumeet-docker serves the management server under /mgmt).',
			variables: { host: { default: 'edumeet.example.com' } }
		} ],
		security: [ { bearerAuth: [] } ],
		tags: withRouteTags(services.map((doc) => ({ name: doc.title, description: doc.description })), routes),
		paths,
		components: {
			securitySchemes: {
				bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT', description: 'The `accessToken` from `POST /authentication`.' }
			},
			schemas
		}
	};
};
