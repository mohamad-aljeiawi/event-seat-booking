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
pnpm check    # fast checks: format, lint, types, layer boundaries, enum drift
```

The tests reach PostgreSQL on localhost:5432 and Redis on localhost:6379. If those ports are taken on your machine, start compose with `POSTGRES_PORT=55432 REDIS_PORT=56379` and run the tests with `DATABASE_URL=postgres://booking:booking@localhost:55432/booking REDIS_URL=redis://localhost:56379`.

To start again from an empty database: `docker compose down -v`.

## Layout

```
core/db              how the server reaches PostgreSQL: client, SQL-file migrations, the database clock
packages/contracts   the API's request, response and error shapes, shared by the server and the page
packages/i18n        every user-facing text, in English and Arabic
packages/booking     the booking rules as pure functions, shared by the API and the workers
packages/database    the schema: migrations (plain SQL), table and enum types, the seed
packages/events      reads the events and each viewer's seat map
apps/api             NestJS HTTP API
apps/worker          NestJS background worker
apps/web             Next.js page
apps/migrate         applies migrations and seeds, then exits
tests/               integration tests (tests/integration) and the load script (tests/load)
tools/               the fast checks: layer boundaries (pnpm layers), enum drift (pnpm enums)
infra/nginx          the reverse proxy in front of the two API instances
```

Imports flow one way: `apps` and `tests` → `packages` → `core`. `pnpm layers` enforces it.
