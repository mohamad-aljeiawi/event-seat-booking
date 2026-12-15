# Rules of this repository

Event Seat Booking Service: a practical task for a job application. People hold seats for one event (10 minutes), confirm them into bookings, or join a waitlist that gets released seats. A NestJS API (two instances behind nginx), NestJS workers (two processes), PostgreSQL, Redis, and one Next.js page. Reviewers clone the repo, run `docker compose up`, the tests and the load script, and read the history. They check R1, R5, R7, R8 and R10 first.

## Read first, every task

1. `docs/TASK.md`: the brief. The source of truth for every endpoint, field, error code and rule (R1 to R10, T1 to T5).
2. `docs/ASSUMPTIONS.md`: our product decisions. Where it and the brief differ, it wins; it only ever adds to the brief.
3. `docs/decisions/`: every engineering decision already made, one file each. **A question answered there is not a question.** Read it before asking anything.

Unsure of a rule and not covered by those three? Stop and ask. Never guess a product rule.

## Repository layout

```
core/       product-agnostic mechanism (database client, migrations runner)   → skill: core-rules
packages/   product libraries: contracts, i18n, booking rules, database…      → skill: package-rules
apps/       what runs on its own: api, worker, web, migrate                    → skill: app-rules
tests/      integration tests (T1–T5), the load script and the chaos script   → skill: test-rules
tools/      fast checks (layers, enums), stack:env
infra/      nginx
docs/       TASK.md, ASSUMPTIONS.md, decisions/
```

Database work (a migration, a query, a transaction, any time rule) also loads the `database-rules` skill.

## Where does code go? (ask in order)

```
1. Does it run on its own?                         → apps/
2. Would it exist in ANY project of this shape?    → core/
3. Is it a test or a load script?                  → tests/
4. Otherwise                                       → packages/
```

**Load the matching skill before creating, editing or reviewing files in that folder.**

## Always-on rules

- Import direction: `apps`, `tests` → `packages` → `core`. Never the reverse, never app → app. Import a member only through its `src/index.ts` door. `pnpm layers` checks it.
- Booking rules live once, in `packages/booking` (pure) and the server package that owns the feature (with its SQL in `src/data.ts`). Apps hold no rule and no SQL: a controller or a job handler parses, calls a package, returns.
- **The database clock only.** Every time rule (expiry, the rate-limit window, idempotency's 24 hours) uses PostgreSQL's `now()` or Redis's time, never `Date.now()` on a server.
- **R1 lives in the schema.** `hold_seats` has the seat as its primary key; never weaken it, never work around it. Concurrency is decided by the database (constraints, row locks, conditional updates), not by application checks alone.
- Enumerated values are native PostgreSQL enum types in UPPERCASE. `packages/database/src/enums.ts` is their only TypeScript copy and the only place they map to the API's lowercase values. `pnpm enums` fails on drift. The seat status a user sees is derived at read time, never stored.
- The API's shapes come from `packages/contracts` exactly as the brief writes them. Additions are allowed; changes are not.
- Every user-facing text comes from `packages/i18n`, in English and Arabic.
- Environment variables are read only in an app's `src/setup.ts` and `tests/support/env.ts`.
- Comments: only a short doc comment on an export whose name is not enough, or one or two lines of WHY where the code looks wrong but is not (concurrency, a measured quirk). No history, no task numbers, no restating the code, no commented-out code, no TODOs.
- Isolate for free, abstract only when earned: no interface until a second real implementation exists.

## Working in parallel

Several agents work at once. Keep your changes from colliding:

- Add new files rather than growing shared ones. A feature is its own package (`packages/<feature>`), its own Nest module folder in the app, its own test file.
- The shared lists that every feature touches (`apps/api/src/app.module.ts`, `apps/worker/src/worker.module.ts`) take one line per feature. Add yours on its own line; nothing else.
- A migration is a new file `packages/database/migrations/<YYYYMMDDHHMMSS>_<what>.sql`, timestamped in UTC when you create it. Never edit a committed one. If a rebase puts yours before one that landed, rename yours to now.
- A new decision is a new file in `docs/decisions/`.
- `pnpm-lock.yaml` conflicts: take the incoming lockfile and run `pnpm install`; never resolve by hand.
- `packages/contracts` and the schema already cover every endpoint and table of the brief. If you need to change one, say so in the commit message.
- Changes to `core/` are serial: one agent at a time.

## Commands

```
docker compose up --build    everything: postgres, redis, migrate+seed, 2 api, nginx :8080, 2 workers, web :3000
pnpm test                    integration tests against the running services
pnpm load                    the load script against the running services
pnpm load:chaos [quick|long] the chaos load script (messy, impatient people) against them
docker compose run --rm tests [test | load | load:chaos quick]   the same three, with only Docker
pnpm check                   fast checks: prettier, eslint, typecheck, pnpm layers, pnpm enums, pnpm test:unit
pnpm stack:env <1-9> | off   give this worktree its own stack (writes .env), or go back to the default
```

## Running an isolated stack in a worktree

Each agent's worktree runs its own stack, so parallel agents never stop or overwrite each other's containers, volumes, images or ports (`docs/decisions/parallel-stacks.md`):

```
pnpm install
pnpm stack:env 2                 # .env: project event-seat-booking-2, API 8280, web 3200, PostgreSQL 55632, Redis 56579
docker compose up --build -d     # this worktree's stack only
pnpm test && pnpm load           # read the same .env: they reach this stack
docker compose down -v           # stops and empties this stack only
```

Pick a slot no other worktree uses (`docker compose ls` lists the running ones). The main checkout keeps no `.env`: plain `docker compose up` must always give 8080 and 3000.

## How we work

- Commit in small steps, each with a clear message saying what and why. Reviewers read the history.
- Work on a task branch in your own worktree. When the task is done (see below), merge it into `main` without squashing (`git merge --no-ff`) and push `main`. Never force-push, never rewrite `main`'s history.
- Unsure how a library works? Read its official docs first.
- Changing a rule (this file, a skill, `pnpm layers`, `pnpm enums`): only when it is imprecise, never to get code past it. Explain the conflict and ask the owner first. A rule change is its own commit.

## Before finishing any task

`pnpm check` passes. If you touched runtime code: `docker compose up --build`, then `pnpm test`, and both pass. Then commit, rebase the task branch on the latest `main`, rerun the checks and tests if `main` moved, merge into `main` without squashing, and push `main`.
