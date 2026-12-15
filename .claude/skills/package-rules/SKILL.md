---
name: package-rules
description: Rules for the packages/ folder, the product libraries (contracts, i18n, booking, database, events, and one server package per feature). Use before creating, editing, splitting or reviewing a package, when deciding where a booking rule or a query goes, or when a feature needs a new package.
paths:
  - 'packages/**'
---

# packages/ rules

## Critical rules

1. A package never imports from `apps/` or `tests/`, and only from packages of a strictly lower layer, and core/. Same-layer imports are forbidden: change a layer number instead.
2. Import through the door only (`@app/<name>`), and declare it in `package.json` as `"workspace:*"`.
3. No environment reads, no secrets, no side effect on import. Clients (the database, Redis) and config are passed in as parameters.
4. No framework (NestJS, React, Next): the framework stays in the app, and the package gets plain values.
5. Time comes from the database clock, read in SQL (`now()`), never `Date.now()`.

## The packages

| Package       | Layer | Runtime    | What it is                                                                                              |
| ------------- | ----- | ---------- | ------------------------------------------------------------------------------------------------------- |
| `contracts`   | 0     | everywhere | The wire contract: every endpoint's request and response schema (zod), error codes and status, headers. |
| `booking`     | 1     | everywhere | Pure booking rules: no I/O, no clock. Shared by the API, the workers and the page.                      |
| `i18n`        | 1     | everywhere | Every user-facing text, English and Arabic.                                                             |
| `live-client` | 1     | everywhere | The client side of the live stream: connects with X-User-Id, reconnects, re-reads once per connection.  |
| `database`    | 2     | server     | The schema: migrations, table types, enum types and their API mapping, the seed. No feature query.      |
| `events`      | 3     | server     | Reads the events.                                                                                       |
| `seats`       | 3     | server     | Who has each seat (`seat_states`), the seat map, locks, and the hold lifecycle (`openHold`, `endHold`). |
| `settlement`  | 3     | server     | The hand-off from an ended hold to the workers: queue, job ids, recovery query. No job logic.           |
| `changes`     | 3     | server     | The hand-off from a committed change to the live stream: one Redis channel, what changed by name.       |

A feature that writes (holds, confirm and cancel, the waitlist, idempotency, the rate limit, live updates) is its own **server** package at **layer 4**: `packages/holds`, `packages/waitlist`… It owns its transactions, keeps all its SQL in `src/data.ts`, and puts its pure decisions (the gap rule, which seats an offer gets) in `packages/booking` when another consumer needs them. Its transaction for a user's request starts with `lockUser` (docs/decisions/per-user-lock.md); it takes, ends and releases seats only through `@app/seats`, and hands ended holds to the workers only through `@app/settlement` (both layer 3, hence layer 4).

## Create a new package only if

1. it has two or more consumers (two apps, an app and the tests, a worker and the API), or
2. it has different rules from its neighbours: a different runtime, or it holds SQL that an app may not.

One-sentence test: describe it in one sentence without "and". Name it by content (`holds`, `waitlist`), never `utils`, `shared`, `common`.

## Structure

```
packages/<name>/
├─ package.json   name "@app/<name>", "app": { "layer": N, "runtime": "everywhere" | "server" }, "exports": { ".": "./src/index.ts" }
├─ tsconfig.json  extends ../../tsconfig.base.json
├─ README.md      one sentence + the public surface
└─ src/
   ├─ index.ts    the only door
   └─ data.ts     all SQL of a server package
```

Packages run from their `.ts` source everywhere (Node type stripping in the server image, Vitest in tests, Next.js transpiles the everywhere ones). So relative imports end in `.ts`, and only erasable TypeScript is allowed: no `enum`, `namespace` or parameter properties.

## What never leaves a package

- Raw database rows: map them to the contract's shapes or to plain values first.
- Raw errors: throw `AppError(code, details)` from `@app/contracts`; the API renders the message from `@app/i18n`. A package returns codes, never user-facing text.
- Database enum values (`ACTIVE`): use `toApi` from `@app/database` to get the API's value.

## Checklist

```
- [ ] Placement passes the questions above
- [ ] Imports only lower layers and core/, through doors, declared in package.json
- [ ] No env read, no framework, no side effect on import
- [ ] Server package: all SQL in src/data.ts; time from now()
- [ ] Exports only what consumers use
- [ ] pnpm check passes
```
