# API reference

`index.html` is the reference of the management server's REST API. Open it in a browser; it works as a local file. `openapi.json` is the same in OpenAPI 3.1, for other tools.

The reference is published at <https://edumeet.github.io/edumeet-management-server/> as it is on `main`, by [.github/workflows/apidocs-pages.yml](../../.github/workflows/apidocs-pages.yml).

Both are generated. Do not edit them; run `npm run docs:api` and commit the result. `test/apidocs.test.ts` fails when they are stale.

## Where the content comes from

| Content | Source |
| --- | --- |
| Introduction: signing in, roles, queries, errors | [intro.md](intro.md) |
| Paths and methods | `<service>.shared.ts` |
| Fields and their descriptions | the TypeBox schemas in `<service>.schema.ts` (`{ description: '…' }`) |
| Fields never sent to clients | found by running the service's external resolver |
| Summaries, access rules, errors | `<service>.docs.ts` |
| Plain pages outside the services (`/auth/…`) | [src/auth/pages.docs.ts](../../src/auth/pages.docs.ts) |
| Which services and pages are included | [src/apidocs/registry.ts](../../src/apidocs/registry.ts) |

## Documenting a service

1. Add descriptions to the fields in `<service>.schema.ts`.
2. Write `<service>.docs.ts` next to it (see `rooms.docs.ts`). For each method, say what each of the four kinds of caller may do, from the service's hooks in `<service>.ts`. The build refuses a method without all four.
3. Add it to `documentedServices` in `src/apidocs/registry.ts`, add the schemas it references to `referencedSchemas`, and remove it from `NOT_DOCUMENTED_YET` in `test/apidocs.test.ts`.
4. Run `npm run docs:api` and check the result in `index.html`.

When you change a service's hooks, update the access rules in its `.docs.ts`.

The page loads [Scalar](https://github.com/scalar/scalar) from jsDelivr, pinned to one version with a subresource integrity hash (see `src/scripts/apidocs.ts`).
