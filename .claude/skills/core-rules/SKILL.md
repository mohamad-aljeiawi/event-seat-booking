---
name: core-rules
description: Rules for the core/ folder, the product-agnostic mechanism (today core/db: the PostgreSQL client, the SQL-file migration runner, the database clock). Use before creating, editing, reviewing or moving any file under core/, or when deciding whether code belongs there.
paths:
  - 'core/**'
---

# core/ rules

## Critical rules

1. core/ imports nothing from `packages/`, `apps/` or `tests/`.
2. core/ holds no product knowledge: no product word (event, seat, hold, booking, waitlist, section, offer, venue), no table name, no product value. `pnpm layers` (L11) checks the words, in code and comments.
3. core/ never reads environment variables and has no side effect on import. Everything it needs (a connection string, a pool size, a folder) is passed in.
4. No framework in core/ (no NestJS, React, Next).
5. Changes to core/ are serial: one agent at a time. Stop and tell the owner before editing core/ while other work is in flight.

## Does this code belong in core/?

All three must be true:

1. **Generic**: it would exist in any project of this shape (TypeScript services on PostgreSQL and Redis).
2. **Mechanism, not content**: how things run, not what runs. Applying SQL migrations from a folder is mechanism; the schema is content.
3. **Needed now**: the product uses it today.

Otherwise it belongs in `packages/`.

## Members

| Member    | Runtime | Responsibility                                                                                                                             |
| --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `core/db` | server  | `createDatabase` (Kysely over a `pg` pool), `migrateToLatest` (plain `.sql` files, one transaction, a lock), `databaseNow`, `pingDatabase` |

A new member is an architecture decision: ask the owner, and add it to `CORE_DEPS` in `tools/layers/src/config.ts`.

## Structure

```
core/<member>/
├─ package.json   name "@app/core-<member>", "app": { "runtime": "everywhere" | "server" }, "exports": { ".": "./src/index.ts" }
├─ README.md      one sentence + every value it expects to be given
└─ src/index.ts   the only door
```

Relative imports end in `.ts` (Node runs this code from source). Only erasable TypeScript: no `enum`, no `namespace`, no parameter properties (`erasableSyntaxOnly`).

## Checklist

```
- [ ] No import from packages/, apps/ or tests/
- [ ] No product word (pnpm layers L11)
- [ ] No env read, no side effect on import
- [ ] README lists every value the caller passes in
- [ ] pnpm check passes
```
