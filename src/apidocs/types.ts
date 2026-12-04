import type { TObject, TSchema } from '@feathersjs/typebox';

export type ServiceMethod = 'find' | 'get' | 'create' | 'update' | 'patch' | 'remove';

/**
 * The kinds of caller the access rules tell apart. Tenant admins and tenant owners have the
 * same rights (owners are the tenant's informal legal contact), so they share one column.
 */
export type Caller = 'superAdmin' | 'tenantAdmin' | 'roomOwner' | 'user';

export const callerTitles: Record<Caller, string> = {
	superAdmin: 'Super admin',
	tenantAdmin: 'Tenant admin or owner',
	roomOwner: 'Room owner',
	user: 'Other user of the tenant'
};

export interface ErrorDoc {
	status: number;
	when: string;
}

export interface MethodDoc {
	summary: string;

	/** Markdown, shown above the access table. */
	description?: string;

	/**
	 * What each kind of caller may do with this method, as written in the service's hooks.
	 * All four are required, also when the answer is "None.".
	 */
	access: Record<Caller, string>;

	/**
	 * What a request without a valid access token may do. Leave it out when such a request is
	 * refused with 401, as for most methods; test/apidocs.test.ts checks that it is.
	 */
	anonymous?: string;

	/**
	 * The successful answer, when it is not the service's entry (or a page of entries for find):
	 * services that are not a database table answer with their own object. Required for every
	 * method of a service without a `result` schema.
	 */
	response?: ResponseDoc;
	errors?: ErrorDoc[];
}

export interface ResponseDoc {
	status: number;
	description: string;

	/** The body; leave it out when there is none. Needs an $id, like every documented schema. */
	schema?: TObject;
}

/** One accepted request body, for create methods whose body depends on the caller. */
export interface BodyVariant {
	schema: TObject;

	/** Who sends this shape. */
	for: string;
}

export interface ServiceDoc {

	/** Feathers service path, as in <service>.shared.ts. */
	path: string;

	/** The methods the service exposes externally, as in <service>.shared.ts. */
	methods: readonly ServiceMethod[];

	/** Title of the section in the reference, and its introduction in Markdown. */
	title: string;
	description: string;
	schemas: {

		/**
		 * The service's entry, before the external resolver removes fields. Leave it out for a
		 * service that is not a table; then every method documents its own `response`.
		 */
		result?: TObject;

		/** The query of find; leave it out when find takes none. */
		query?: TSchema;
		create?: TObject | BodyVariant[];
		patch?: TObject;
	};

	/**
	 * The service's external resolver. The generator runs it on a sample record to find the
	 * fields it never sends to clients, and leaves those out of the response schema.
	 */
	// eslint-disable-next-line no-unused-vars
	externalResolver?: { resolve: (data: never, context: never, status?: never) => Promise<unknown> };
	methodDocs: Partial<Record<ServiceMethod, MethodDoc>>;
}
