# Libraries (task 01)

- **Kysely** (query builder) over `pg`: typed SQL that stays SQL. Row locks (`for update`), conditional updates, `on conflict`, raw SQL when needed. It has no schema sync, so it can never create or change a table; migrations are plain `.sql` files run by `core/db`.
- **BullMQ** on Redis for background jobs: delayed jobs for expiries, retries, stalled-job recovery when a worker dies. It delivers at least once; "exactly once" (R10) comes from doing each job's work in one database transaction that is safe to repeat.
- **Vitest** for the integration tests: runs TypeScript and the workspace packages directly, `Promise.all` concurrency is plain code.
- **tsup with SWC** builds the two Nest apps: Nest needs decorator metadata, which Node's type stripping and esbuild cannot emit. Only the app's own files are compiled; dependencies stay external.
- **pnpm workspaces** (strict `node_modules`, so an undeclared dependency fails), **zod** for every contract, **ioredis** for Redis.
- TypeScript is pinned to 6.0: typescript-eslint does not support 7 yet.

**Why:** each is the smallest tool that does the job without hiding the concurrency, and none needs an account or a paid service.
