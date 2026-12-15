# @app/tests

Integration tests and the load script. Both run against the services `docker compose up` started: the API through nginx at http://localhost:8080, PostgreSQL at localhost:55432 and Redis at localhost:56379 (override with `API_URL`, `DATABASE_URL`, `REDIS_URL`). No mocks: every test talks to the real PostgreSQL and Redis.

- With only Docker: `docker compose run --rm tests [test | load | load:chaos quick]` runs the same scripts in a container on the stack's network (`API_URL`, `DATABASE_URL`, `REDIS_URL` point at the services); the results files land in the host's `docs/`.
- `pnpm test` (from the root): Vitest, `integration/**/*.test.ts`, one file at a time (they share one database).
- `pnpm load` (from the root): `load/run.ts`, run by Node from source.
- `pnpm load:chaos [quick|long] [--seed <n>]` (from the root): `load/chaos/run.ts`, a crowd that behaves like real people (double clicks, cut connections, two tabs, walk-aways, spammers, snoopers, malformed requests…), written black-box from `docs/TASK.md`, `docs/ASSUMPTIONS.md`, `@app/contracts` and the migrations. It checks the rules in database snapshots during the run and after the workers settle, and writes its summary to `docs/chaos-results.md`; exit code 1 when a check fails. `quick` takes about 2 minutes, `long` about 12, so real 10-minute expiries hand their seats to the waitlist.
- The workers run during the tests. A file that reads a hold their sweep would settle pauses them (`connectWorkers().pause()`) and runs worker logic itself with `@app/release`; the pause is leased and renewed while the run lives, so a killed run leaves the workers paused for at most about 6 s (`workers.test.ts` proves it), and `support/global-setup.ts` and `pnpm load` also resume them before they start. `workers.test.ts` drives the running workers through their queue.
- `live.test.ts`: page-like viewers (`support/live.ts`, built on the page's own `@app/live-client`) on both API instances receive holds, worker releases and offers within 2 seconds, and recover after a cut connection. `announce()` tells the live streams about rows a test seeded straight into the database.
- T3's crashing worker is a real process, `support/crashing-worker.ts`, that exits after its nth write while its transaction is still open.
- `support/`: `api()` sends one request as a client would and reports the status, body, answering instance and time; `openDatabase()` and `resetBookingState()` check and reset the database directly; `openRedis()` and `clearRateLimits()` reach Redis; `env.ts` is the only file that reads the environment.

A test checks R1 and the other rules in the database, not only in the responses.

## Screenshots

`pnpm screenshots` drives the web page headless (Playwright, Chromium) through its main states in English and Arabic and writes `docs/screenshots/<locale>-<nn>-<scene>.png`. Every scene empties the booking state first, so run it against your own stack. `live-update` opens a second page as another person, holds seats there, and shows them turn held on the first page (`…-live-update.png`, and the second page in `…-live-update-second-page.png`). `pnpm screenshots hold offer` runs only those scenes. Chromium is installed once with `pnpm --filter @app/tests exec playwright install chromium`.
