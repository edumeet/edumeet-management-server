The management server keeps eduMEET's tenants, users, rooms, roles and meetings. The admin UI and the room servers use this API, and so can your own tools.

This reference lists each service with its fields, the requests it accepts and **who may call it**. The rules about who may call a method are in the "Access" table of each operation.

> Work in progress: only some services are documented so far.
>
> The reference describes the management server's `main` branch, so it can be ahead of the latest release.

## Signing in

Every request needs an access token, sent as `Authorization: Bearer <accessToken>`. The exceptions are signing in itself (`POST /authentication` and the sign-in through an identity provider) and looking up the tenant of a host name (`tenantFQDNs`); such methods have a row "Without sign-in" in their access table.

Accounts with a password get a token like this:

```sh
curl -X POST https://edumeet.example.com/mgmt/authentication \
  -H 'Content-Type: application/json' \
  -d '{"strategy": "local", "email": "admin@example.com", "password": "…"}'
```

The response holds `accessToken` (a JWT, valid for one day by default) and the signed-in `user`. After 10 failed password logins in 15 minutes from one address, the server answers `429` for 15 minutes. Users of a tenant with its own identity provider sign in through it in the browser instead (`GET /oauth/tenant`). `POST /token-refresh` with a valid token returns a new one, up to the session's maximum age.

## Who may do what

Four kinds of caller are told apart:

| Caller | Who |
| --- | --- |
| Super admin | A user with the role `super-admin`, or the room servers' account (`edumeet-server`). May do everything, in every tenant. |
| Tenant admin or owner | A user listed in `tenantAdmins` or `tenantOwners`. Both have the same rights, in their own tenant only. |
| Room owner | A user listed in `roomOwners` for a room. Rights over that room only. |
| Other user of the tenant | Any other signed-in user. |

Rights never reach into another tenant: entries of another tenant behave as if they did not exist (404), or are refused.

## Requests

Each service follows the same pattern:

| Method | Request |
| --- | --- |
| find | `GET /<service>?<query>` |
| get | `GET /<service>/<id>` |
| create | `POST /<service>` with a JSON body |
| patch | `PATCH /<service>/<id>` with the fields to change |
| remove | `DELETE /<service>/<id>` |

## Ids and times

Ids and times (`createdAt`, `updatedAt`) are 64-bit integers in the database and currently come back as JSON strings, for example `"id": "11"`. The schemas below say `integer`. Send numbers in request bodies; strings are refused there.

## Queries

`find` filters with query parameters, in the bracket syntax of the `qs` library:

| Query | Meaning |
| --- | --- |
| `name=lobby` | equal |
| `id[$in][]=1&id[$in][]=2` | one of |
| `id[$nin][]=3` | none of |
| `id[$gt]=100` | greater than (also `$gte`, `$lt`, `$lte`) |
| `name[$ne]=test` | not equal |
| `$sort[name]=1` | sort ascending (`-1`: descending) |
| `$select[]=id&$select[]=name` | return only these fields |
| `$limit=50&$skip=50` | page size and offset (default and maximum page size depend on the server configuration: 100 and 1000 in edumeet-docker) |

Only the fields listed for a service can be filtered on. A query field or operator the service does not know is dropped without an error, so a mistyped filter (`nmae=lobby`, `id[$gtt]=100`) returns the list as if it were not there.

## Errors

Errors come back as JSON with an HTTP status: `400` for a body or query that does not match the schema, `401` without a valid token, `403` when the caller may not do this, `404` for an entry that does not exist or that the caller may not see. Signing in answers `429` after too many failed password logins.

A `500` is a fault on the server, not a refusal.

## WebSocket and the typed client

The same services and methods are also available over socket.io, with the same rules. TypeScript programs can use the typed Feathers client built from this repository (`npm run bundle:client`), which knows every service and its types.

## Real-time events

Every service sends `created`, `updated`, `patched` and `removed` over socket.io when one of its entries changes, with the entry as the service returns it.

- **Who receives them:** only socket.io connections that signed in as a user with the `super-admin` role (see `src/channels.ts`). Other connections, and every REST client, get no events. The room server signs in this way and follows rooms, owners, roles and defaults through these events.
- **No replay:** events sent while a connection was down are not sent again. After a reconnect, a client has to read the current state itself (the room server compares its live rooms with the management server).
- **Cascades send nothing:** entries the database deletes by cascade, for example the rows of a deleted user, send no `removed` event of their own.
