# @app/app-worker

The background worker (a NestJS application context, no HTTP). Docker Compose runs two processes, `worker-1` and `worker-2`. Each connects to PostgreSQL and Redis and logs that it is ready. It holds no booking rule and no SQL: a job handler calls a server package and nothing else.

- `src/setup.ts`: the only file that reads the environment; builds the config and the clients.
- `src/core.module.ts`: provides the config, the database and Redis, and closes them on shutdown.
- `src/readiness.ts`: waits for both connections at start, then logs `<worker id> ready`.
- `src/settle/`: runs the `settle-holds` queue (`@app/settlement`). A `settle-hold` job calls `runSettleJob` from `@app/release`, which also announces what it changed to the live streams; the sweep job, every 5 s and once at start, calls `sweepEndedHolds`. Every second it resumes a pause whose lease has ended (`resumeUnleasedPause`). It logs each hold it releases and each offer it makes (`docs/decisions/settling-a-hold.md`).

Environment (`.env.example`): `DATABASE_URL`, `DATABASE_POOL_SIZE`, `REDIS_URL`, `WORKER_ID`.

`pnpm build` bundles it into `dist/main.js`; `pnpm start` runs it.
