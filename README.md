# Event Seat Booking Service

People hold seats for one event for 10 minutes, confirm them into bookings, or join a waitlist that gets released seats first. A NestJS API (two instances behind nginx), two NestJS worker processes, PostgreSQL, Redis and one Next.js page, all started by `docker compose up`.

The brief is [`docs/TASK.md`](docs/TASK.md), the design answers are in [`DESIGN.md`](DESIGN.md), the product decisions in [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md), and the engineering decisions in [`docs/decisions/`](docs/decisions/).

## How to run

You need only Docker (with Compose v2). Node.js 24 and pnpm 12 are optional, for running the scripts from the host.

### The app

```sh
docker compose up --build        # add -d to get the terminal back
```

This starts PostgreSQL and Redis and runs the migrations and the seed once. Then it starts two API instances behind nginx at **http://localhost:8080**, two workers, and the page at **http://localhost:3000**. The first build downloads the images and dependencies and takes a few minutes; after that, about 30 seconds. `docker compose down -v` stops everything and empties the database.

Every API request needs an `X-User-Id` header (1 to 50 characters), **`/health` included**:

```sh
curl -H 'X-User-Id: alice' http://localhost:8080/health
# {"status":"ok","instance":"api-1","database":"up","redis":"up"}   (503 if either is down)
curl -H 'X-User-Id: alice' http://localhost:8080/events
```

Without the header the API answers `400 INVALID_REQUEST`. The brief says "Every API request needs the X-User-Id header" and lists `/health` among the endpoints, so we apply it there too. The Docker health checks send `X-User-Id: healthcheck` ([ASSUMPTIONS 3.4](docs/ASSUMPTIONS.md#34-x-user-id-on-every-request-health-included)). In Windows PowerShell, type `curl.exe`, not `curl`.

### The tests, the load script and the chaos script

All three run against the stack that `docker compose up` started, so start it first (`docker compose up --build -d`) and wait until it is up. Run them either way:

| What                                         | Docker only                                      | From the host (Node.js 24, pnpm 12) | Takes         |
| -------------------------------------------- | ------------------------------------------------ | ----------------------------------- | ------------- |
| Integration tests (149, T1 to T5 among them) | `docker compose run --rm tests`                  | `pnpm install`, then `pnpm test`    | about 1.5 min |
| The brief's load script                      | `docker compose run --rm tests load`             | `pnpm load`                         | about 10 s    |
| The chaos load script, quick                 | `docker compose run --rm tests load:chaos quick` | `pnpm load:chaos quick`             | about 2 min   |
| The chaos load script, long                  | `docker compose run --rm tests load:chaos long`  | `pnpm load:chaos long`              | about 12 min  |

- **Docker only.** `tests` is a compose service behind a profile, so `docker compose up` does not start it, and it does not start or touch the stack either. Its image is built on first use from the same build stage as the API, which takes seconds once the stack is built. It reaches nginx, PostgreSQL and Redis on the compose network. The load scripts write their reports into your `docs/` folder. After pulling new code, rebuild it with `docker compose build tests`.
- **From the host.** Install pnpm with `npm install --global pnpm@12`. The tests also reach PostgreSQL on `localhost:55432` and Redis on `localhost:56379`. We use uncommon ports so the tests never reach a PostgreSQL or Redis already installed on your machine. If those ports are taken too, `pnpm stack:env 1` moves the whole stack (API 8180, page 3100, PostgreSQL 55532, Redis 56479) for compose, the tests and the load scripts at once. `pnpm stack:env off` goes back.
- **`pnpm load`** resets the bookings first (every seat starts free) and starts 1,000 users within 5 seconds (`--window <s>`, up to 60, spreads them out). It prints the brief's five figures and writes [`docs/load-results.md`](docs/load-results.md).
- **`pnpm load:chaos`** is a second script on top of the brief's: a crowd that behaves like real people. They double-click, lose their connection, open two tabs, walk away from holds, spam, try to confirm other people's holds and send malformed requests. It was written black-box from the docs and the contracts alone. It checks the rules in database snapshots during the run and after the workers settle, then writes [`docs/chaos-results.md`](docs/chaos-results.md), and exits 1 if any check fails. It does not reset anything, so run it on a fresh stack: `docker compose down -v`, then `docker compose up -d`. `long` lasts past the 10-minute expiry, so real expiries hand seats to the waitlist.
- `pnpm check` (host only) runs the fast checks: format, lint, types, layer boundaries, enum drift and unit tests.

## Assumptions

Each point below is listed with its reason in [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md). Each only adds to the brief; no endpoint, field or code of the brief changes.

**Holds**

- **No new isolated seat.** A hold is refused with `409 SEAT_GAP` if it would leave a new single free seat alone in a row. The answer lists up to 3 alternatives in the same row. The rule does not apply to waitlist offers or to seats released by expiry. Random picks in the load script hit it often, and it counts as expected (1.1).
- **No limit on total bookings per user** (1.3).
- **Cancelling a hold whose time has passed** answers `409 HOLD_NOT_ACTIVE` (1.4).

**Waitlist**

- **Waiting and holding never overlap.** One waiting entry per user for the whole event, not per section. No hold while waiting (`409 ON_WAITLIST`), and no joining while holding. No joining while the section still has enough free seats (`409 SEATS_AVAILABLE`) (2.2 to 2.4).
- **Released seats wait for the queue.** In a section with a waitlist, released seats are held back until a worker gives them to the queue, never sold to whoever clicks first (2.5).
- **One release can make several offers**, in join order. An entry that does not fit keeps its place (2.6).
- **An entry gets one offer and then leaves the queue**, whatever the user does with the offer (2.8).

**Requests**

- **Rate limit.** A sliding 60-second window in Redis, counting every hold request, refused ones too (3.1).
- **Idempotency.** A replay with the same `Idempotency-Key` returns the first response, refusals included, and does not count against the rate limit (3.2).
- **X-User-Id** is percent-encoded UTF-8, so Arabic and other names work. It is required on every request, `/health` too (3.4, 3.5).
- **The load script** starts its 1,000 users in a 5-second burst, the case that tests R1. A user who sees fewer free seats than it wanted takes what is left (6.1, 6.2).

## What we skipped, and why

- **Login and payments** (and emails, cloud deployment): out of scope in the brief.
- **Impersonation.** With no login, anyone can send someone else's name in `X-User-Id` and act as them. Stopping it needs authentication, which the brief leaves out. Every rule still holds per name.
- **A transactional outbox for live updates.** A seat change is published to the open pages after its transaction commits. A process that dies between the commit and the publish leaves open pages showing the old status until that seat changes again or the page reconnects. It affects only what the page shows: the database still decides every hold ([live-updates](docs/decisions/live-updates.md#known-limit-a-publish-lost-after-its-commit-owner-2026-12-15)). Hand-offs to the workers do not have this gap: a sweep recovers any job that was lost.
- **Cleanup of idempotency records older than 24 hours.** They are ignored and overwritten, never deleted ([idempotency](docs/decisions/idempotency.md)).
- **A per-user limit on total bookings** (ASSUMPTIONS 1.3): the brief does not ask for one.
- **The position in a waitlist join's `201` is a snapshot.** During a burst of joins it can be a few places off; `GET /me` is always exact. Counting under a lock on every join would slow all joins (ASSUMPTIONS 2.9).
- **With every worker down**, ended holds in a section with a queue stay held back until a worker starts. Open pages show them as held until then ([settlement-hand-off](docs/decisions/settlement-hand-off.md)). Seats in a section with no queue go back on sale at once, without a worker.
- **Metrics and alerts.** DESIGN.md lists what we would watch; nothing exports metrics yet.

## What we would do next with more time

1. **Scale the live updates.** Use a versioned change stream and an in-memory map per instance instead of a full re-read on every reconnect. Tune nginx for many open streams. This and the other limits at 200,000 people are in [DESIGN.md §2](DESIGN.md#2-what-breaks-first-at-50000-seats-and-200000-people).
2. **Add the transactional outbox** for live-update publishes.
3. **Add metrics and alerts**: the correctness alarms of DESIGN.md §3 first (double bookings, unsettled holds, deadlocks).
4. **Clean up idempotency records** with a periodic delete in batches, or a table partitioned by day.
5. **Protect against resellers**: a per-user booking limit, and a real login so a name cannot be impersonated.
6. **Add CI** that runs `pnpm check`, then the Docker-only tests and `pnpm load` on every push.

## Live updates

The page gets seat changes by **server push: server-sent events read with `fetch`**, not by polling ([ASSUMPTIONS 4](docs/ASSUMPTIONS.md#4-live-updates), [live-updates](docs/decisions/live-updates.md)).

- **Why push.** Polling every second from every open page makes load grow with the number of viewers, which is exactly the problem at 200,000 people. With push, load grows with the number of changes.
- **Why `fetch` and not `EventSource` or WebSocket.** The browser's `EventSource` and `WebSocket` cannot send a custom header, and the brief requires `X-User-Id` on every request. A `fetch` stream sends it as a real header and goes through the same check as every other request. Putting the user id in the URL or in a cookie would not be the header the brief names. The page only listens, so a one-way stream is all it needs.
- **How it works.** Every committed change (from either API instance or either worker) is announced on a Redis channel, naming the seats that changed. Each API instance re-reads those seats and sends every viewer the status as that viewer sees it, `mine` included.
- **Reconnecting.** On every (re)connection the page re-reads the whole map once, so nothing is missed. After a drop it shows "Reconnecting…" and retries with backoff. The page sends no request on a timer.

## AI sessions

The work was planned with an AI chat assistant (Claude), then built by Claude Code agents, one task at a time, several in parallel worktrees. The logs are in [`docs/ai-sessions/`](docs/ai-sessions/):

- **The planning chat** (Claude chat, where the task prompts were written): [docs/ai-sessions/00-planning-chat.md](docs/ai-sessions/00-planning-chat.md) (the chat was in Arabic; this is an English rendering, not a verbatim export)
- [`…-planning-sharedcore-foundation.txt`](docs/ai-sessions/2026-12-15-201158-planning-sharedcore-foundation.txt): tasks 01 and 02, the foundation (schema, enums, Docker, nginx) and the shared booking core, with the owner's answers to the agent's questions.
- `…-task-03a-holds-api.txt`, `…-task-03b-workers.txt`, `…-task-03c-waitlist-endpoints-and-me.txt`, `…-task-03d-web-page.txt`: the four features, built in parallel.
- `…-task-04-live-seat-updates-by-server-push.txt`, `…-task-05-load-script.txt`, `…-task-06-ui-polish.txt`, `…-task-07-human-chaos-load-test-black-box.txt`.

The commit history shows each task on its own branch, merged without squashing.

## Where the AI was wrong

Each item gives what the AI did, how it was found, and what changed, with the evidence. "Planning AI" is the Claude chat that wrote the task prompts; the other items are Claude Code agents. Line numbers refer to the files in `docs/ai-sessions/`.

1. **A rule copied without adapting it.**
   - _What happened:_ the Task 01 agent wrote CLAUDE.md from a reference project and kept its "Never push, never touch `main`. The owner merges." (f81172b), although the task asked it to adapt, not copy (planning log, lines 42 to 43). The later tasks told agents to merge and push, which contradicted the rule.
   - _How it was found:_ the Task 03c agent reported the conflict: "CLAUDE.md says never push and never touch main, but this task's instructions said to merge and push" (03c log, line 314).
   - _What changed:_ the rule was replaced in 203d3b8, "rules: agents merge their task branch into main and push it".
2. **nginx resolved the API addresses only at startup.**
   - _What happened:_ after the stack was recreated for the port change, an API container came back with a new address, and nginx kept sending every request to the other instance.
   - _How it was found:_ by a test. The foundation test "answers GET /health from both API instances" failed (planning log, lines 4498 and 4523: "nginx caches the API containers' IPs at startup and sends traffic to a stale one after recreation").
   - _What changed:_ in e52416c, nginx asks Docker's DNS again every 5 seconds (`resolver … valid=5s`, `server … resolve`).
3. **A bug reported without testing it.**
   - _What happened:_ the Task 03d (web page) agent reported that "/events/:id/seats, /me, the hold endpoints and the waitlist endpoints all answer 404" (03d log, lines 149 to 151).
   - _How it was found:_ the owner replied that `/seats` had existed since Task 01 and asked for the cause (line 220). The agent admitted: "I had only curled /me, which 404s, and wrongly listed /seats as broken" (line 236), and "I put /seats on that list without testing it, and I was wrong to" (line 611).
   - _What changed:_ nothing in the code, because there was no bug. The evidence is the session log only.
4. **The first workers could deadlock.**
   - _What happened:_ a settlement expired its own hold first, then the other waiting users' holds. Two settlements whose hold owners each waited in the other's section locked two holds in opposite orders.
   - _How it was found:_ the agent suspected it while re-checking its lock order (03b log, line 596). It then wrote a test, which hit PostgreSQL's "deadlock detected" on every run with the old code (lines 652 and 862).
   - _What changed:_ in ce099ba, every hold a settlement ends is locked in id order before any waitlist entry. The test is in `tests/integration/offers.test.ts`, and the decision is in [settling-a-hold](docs/decisions/settling-a-hold.md).
5. **Screenshot scenes that did not prove what they claimed.**
   - _What happened:_ three error scenes (gap, unavailable, rate limit) passed only because a `NOT_FOUND` alert appeared, and any alert satisfied the check (03d log, lines 414 to 416 and 632). In the offer scene, filling section D ran into another user's hold, and a `.catch(() => {})` swallowed the error, so the section never filled (line 903).
   - _How it was found:_ the agent checked each screenshot against the state it claimed to show.
   - _What changed:_ each error scene now waits for its own code's message. This was fixed before the script's first commit, 66fe35b. The swallowed error was removed in d0c15d5, "tests: make every screenshot scene prove its own state".
6. **A flaky test from the wrong wait.**
   - _What happened:_ the dropped-connection test of the live updates waited for the `/me` read, which can land before the seat map is applied.
   - _How it was found:_ it failed once in a full run after passing twice alone (task-04 log, lines 741 to 749: "a bug in my test client rather than the product").
   - _What changed:_ the test client now logs a `map` entry once the full map is applied, and the test waits for it ("Stable across 5 runs", line 757). This was fixed before the first commit of those files (c2e264b), so the session log is the only evidence.
7. **The chaos script's own false alarms, and a check that silently did not run.**
   - _What happened:_ the first full run flagged 16 failures of check X2. They came from the script itself: it compared `/me` with what each simulated person believed before taking the server's answer (task-07 log, lines 402 and 669). Later, in a long run, the opening burst took all 500 seats in 2.4 s, so the look-alike-names check never ran, and the run still passed.
   - _How it was found:_ by reading the failure details, and by checking which scenarios actually happened in the long run.
   - _What changed:_ the X2 fix came before the first commit (911b2aa), so the session log is the only evidence for it. In df03669, the look-alike pair waits until a seat comes free, and the summary says whether that check was exercised. Only this scenario reports "exercised / not exercised"; the other checks are evaluated on every run.
8. **Planning AI: "live.ts is the only page file that changes".**
   - _What happened:_ the Task 04 prompt said so (task-04 log, line 48). Followed literally, every pushed change would make every viewer re-read the whole map, which defeats the point of push.
   - _How it was found:_ the coding agent raised it before building: "every push would make every viewer re-read the full map, so cost = viewers × changes, which defeats the reason for push" (lines 85 to 89).
   - _What changed:_ the owner chose "live.ts plus small wiring". The page applies the pushed statuses (5a24f4b).
9. **Planning AI: "with Redis down no hold can be created anyway".**
   - _What happened:_ this was given as the reason that a lost publish could only come from a process dying between commit and publish (task-04 log, line 1044).
   - _How it was found:_ the coding agent corrected it. Only creating a hold needs Redis, for the rate limit. Confirm, cancel and joining or leaving the waitlist use no Redis before they commit, so they can commit and lose their announcement. The decision stood anyway, for a reason the agent found: when Redis comes back, every API instance tells all its viewers to re-read everything (lines 1095 to 1104).
   - _What changed:_ the corrected reasoning is in 687150c ([live-updates](docs/decisions/live-updates.md), "Known limit").
10. **Planning AI: it first advised against the gap rule.**
    - _What happened:_ the owner kept the rule as a product decision ([ASSUMPTIONS 1.1](docs/ASSUMPTIONS.md#11-a-hold-may-not-create-a-new-isolated-single-seat)), and later refined it with the agent (planning log, lines 3872 to 3884).
    - _Evidence:_ the advice is in the planning chat, [docs/ai-sessions/00-planning-chat.md](docs/ai-sessions/00-planning-chat.md), section 5. The rule has been in ASSUMPTIONS.md since the first commit (71585dc).

## Results

The latest runs, from a fresh clone on a fresh stack, through Docker only. The full reports are [`docs/load-results.md`](docs/load-results.md) and [`docs/chaos-results.md`](docs/chaos-results.md).

**Integration tests** (`docker compose run --rm tests`): 19 files, **149 tests passed**, T1 to T5 included, in 74 s.

**`pnpm load`** (1,000 users starting within 5 s):

| Measure                          | Value                                                                                                |
| -------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Seats booked (database)          | **500** of 500 (223 bookings by 223 users)                                                           |
| Double bookings found (database) | **0**                                                                                                |
| Failed requests                  | 194 of 1640, by code: `SEAT_GAP` 176, `SEAT_UNAVAILABLE` 18; 0 faults (5xx or network), 0 unexpected |
| 95th percentile response time    | **8 ms** over all 1640 requests                                                                      |
| Total run time                   | **5.0 s**                                                                                            |

Requests were split evenly over the API instances (api-1 820, api-2 820). 583 users found the event sold out before they could send a hold. Both refusal codes are the rules working: someone else took the seat first (R3), or the pick would leave a single seat alone (ASSUMPTIONS 1.1).

**`pnpm load:chaos quick`**: **PASS**, all 13 checks (C1 to C10, X1 to X3). 602 people sent 5045 requests in 110 s, and 23 database snapshots were checked during the run. The overall p95 was 12 ms, with zero 5xx responses. The look-alike-names check ran this time. The last long run (12 minutes, real expiries handing seats to the waitlist) also passed; see the history of `docs/chaos-results.md` (54f82c2).

## Layout

```
core/db                how the server reaches PostgreSQL: client, SQL-file migrations, the database clock
packages/contracts     the API's request, response and error shapes, shared by the server and the page
packages/i18n          every user-facing text, in English and Arabic
packages/booking       the booking rules as pure functions (the gap rule, an offer's seats)
packages/database      the schema: migrations (plain SQL), table and enum types, the seed
packages/events        reads the events
packages/seats         who has each seat now (the seat_states view), the seat map, how a hold begins and ends
packages/settlement    the hand-off from an ended hold to the workers: queue, job ids, recovery query
packages/release       what a worker does with an ended hold: expire it, release its seats, offer them
packages/holds         create, confirm and cancel a hold, with the rate limit and idempotency
packages/waitlist      join and leave a section's queue, and the live position
packages/me            GET /me: the user's hold, bookings and waitlist entries
packages/changes       announces every committed change on Redis
packages/live          the live stream each API instance serves
packages/live-client   the page's side of the live stream, shared with the tests
apps/api               NestJS HTTP API
apps/worker            NestJS background worker
apps/web               Next.js page
apps/migrate           applies migrations and seeds, then exits
tests/                 integration tests, the load script and the chaos script
tools/                 the fast checks (pnpm layers, pnpm enums) and pnpm stack:env
infra/nginx            the reverse proxy in front of the two API instances
```

Imports flow one way: `apps` and `tests` → `packages` → `core`. `pnpm layers` enforces it.
