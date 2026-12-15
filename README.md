# Event Seat Booking Service

People hold seats for one event for 10 minutes, confirm them into bookings, or join a waitlist that gets released seats first. A NestJS API (two instances behind nginx), NestJS workers (two processes), PostgreSQL, Redis and one Next.js page.

- The brief: [`docs/TASK.md`](docs/TASK.md). Our product decisions: [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md). Engineering decisions: [`docs/decisions/`](docs/decisions/).

## How to run

You need Docker. For the tests and the load script, also Node.js 24 and pnpm 12 (`npm install --global pnpm@12`).

```sh
docker compose up --build
```

It starts PostgreSQL and Redis, runs the migrations and the seed once, then starts two API instances behind nginx at **http://localhost:8080**, two workers, and the page at **http://localhost:3000**.

Every API request needs an `X-User-Id` header (1 to 50 characters):

```sh
curl -H 'X-User-Id: alice' http://localhost:8080/health
curl -H 'X-User-Id: alice' http://localhost:8080/events
```

With the services running, from the repository root:

```sh
pnpm install
pnpm test     # integration tests against the running services
pnpm load     # the load script against the running services
pnpm load:chaos quick   # a crowd of messy, impatient people (2 min; `long`: 12 min); docs/chaos-results.md
pnpm check    # fast checks: format, lint, types, layer boundaries, enum drift, unit tests
```

The tests also reach PostgreSQL on localhost:55432 and Redis on localhost:56379, uncommon ports so they never meet a PostgreSQL or Redis already installed on your machine. If those are taken too, `pnpm stack:env 1` moves the whole stack (API 8180, page 3100, PostgreSQL 55532, Redis 56479) for compose, the tests and the load script at once; `pnpm stack:env off` goes back.

To start again from an empty database: `docker compose down -v`.

## Layout

```
core/db              how the server reaches PostgreSQL: client, SQL-file migrations, the database clock
packages/contracts   the API's request, response and error shapes, shared by the server and the page
packages/i18n        every user-facing text, in English and Arabic
packages/booking     the booking rules as pure functions, shared by the API and the workers
packages/database    the schema: migrations (plain SQL), table and enum types, the seed
packages/events      reads the events
packages/seats       who has each seat now (the seat_states view), the seat map, and how a hold begins and ends
packages/settlement  the hand-off from an ended hold to the workers: queue, job ids, recovery query
packages/release     what a worker does with an ended hold: expire it, release its seats, offer them to the waitlist
apps/api             NestJS HTTP API
apps/worker          NestJS background worker
apps/web             Next.js page
apps/migrate         applies migrations and seeds, then exits
tests/               integration tests (tests/integration) and the load script (tests/load)
tools/               the fast checks (pnpm layers, pnpm enums) and pnpm stack:env
infra/nginx          the reverse proxy in front of the two API instances
```

Imports flow one way: `apps` and `tests` → `packages` → `core`. `pnpm layers` enforces it.
