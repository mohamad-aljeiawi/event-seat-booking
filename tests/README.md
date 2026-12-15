# @app/tests

Integration tests and the load script. Both run against the services `docker compose up` started: the API through nginx at http://localhost:8080, PostgreSQL at localhost:55432 and Redis at localhost:56379 (override with `API_URL`, `DATABASE_URL`, `REDIS_URL`). No mocks: every test talks to the real PostgreSQL and Redis.

- `pnpm test` (from the root): Vitest, `integration/**/*.test.ts`, one file at a time (they share one database).
- `pnpm load` (from the root): `load/run.ts`, run by Node from source.
- The workers run during the tests. A file that reads a hold their sweep would settle pauses them (`connectWorkers().pause()`) and runs worker logic itself with `@app/release`; the pause is leased and renewed while the run lives, so a killed run leaves the workers paused for at most about 6 s (`workers.test.ts` proves it), and `support/global-setup.ts` and `pnpm load` also resume them before they start. `workers.test.ts` drives the running workers through their queue.
- T3's crashing worker is a real process, `support/crashing-worker.ts`, that exits after its nth write while its transaction is still open.
- `support/`: `api()` sends one request as a client would and reports the status, body, answering instance and time; `openDatabase()` and `resetBookingState()` check and reset the database directly; `openRedis()` and `clearRateLimits()` reach Redis; `env.ts` is the only file that reads the environment.

A test checks R1 and the other rules in the database, not only in the responses.
