---
name: test-rules
description: Rules for tests/, covering the integration tests T1 to T5 against the real PostgreSQL and Redis, and the load script. Use before writing, editing or reviewing a test or the load script, or when proving a concurrency rule (R1, R5, R7, R8, R9, R10).
paths:
  - 'tests/**'
---

# tests/ rules

## Critical rules

1. **No mocks** for PostgreSQL, Redis or the API. Tests run against the services `docker compose up` started: the API through nginx (`http://localhost:8080`, both instances), the database and Redis directly. `tests/support/env.ts` is the only file that reads the environment; it also loads the root `.env` that `pnpm stack:env` writes, so in a worktree the tests reach that worktree's own stack.
2. **Check the database, not only the responses.** A rule is proven when the rows say so: no seat in two holds, one booking per hold, one offer per entry. Use `openDatabase()` and SQL.
3. **Every test leaves a known state.** Call `resetBookingState(db)` in `beforeEach` (truncates holds, bookings, waitlist and idempotency records; keeps the event and its seats), and clear the Redis keys your feature owns.
4. **Concurrency is real.** Fire requests together with `Promise.all`, through nginx so they spread over both instances, and assert that both instances answered (`response.instance`).
5. `api()` sends `userId` percent-encoded, as the page does. To send a raw header (an invalid encoding), pass `userId: null` and `headers: { 'x-user-id': … }`.
6. Tests import packages (never apps). Where a test must run worker logic directly (T2, T3), it calls the server package's function, the same one the worker calls.

## Layout

```
tests/
├─ integration/<rule>.test.ts   one file per test of the brief: t1-…, t2-…, plus foundation.test.ts
├─ load/run.ts                  the load script (pnpm load), run by Node from source
└─ support/                     api(), seededEventId(), openDatabase(), resetBookingState(), env;
                                seedHold(), seedWaitingEntry(), claimsOf() for states no endpoint makes yet
```

Files run one after another (`fileParallelism: false`): they share one database.

## The brief's proofs

- **T1**: 200 users hold one seat at once → exactly one 201, 199 × 409; one `hold_seats` row.
- **T2**: 50 runs of confirm vs expiry on a hold at its expiry time → each run ends with exactly one outcome (booking, or seats released), never both, never neither. Move a hold to its expiry with SQL (`update holds set created_at = now() - interval '10 minutes', expires_at = now()`).
- **T3**: a worker throws after its first write while offering seats, then restarts → no seat offered twice, no entry offered twice.
- **T4**: 15 hold requests from one user within a minute, over both instances → exactly 10 not rate-limited, 5 × 429 with `Retry-After`.
- **T5**: one request twice with one `Idempotency-Key` → one hold, identical responses.

## The load script

1,000 simulated users start within one minute; each holds 1 to 4 random free seats and confirms on success. It prints seats booked, double bookings found **by SQL**, failed requests by error code (`SEAT_GAP` is expected, ASSUMPTIONS 1.1), the 95th percentile response time and the total run time.

## Checklist

```
- [ ] No mocks; through nginx; both instances seen
- [ ] Assertions on the database rows, not only on responses
- [ ] State reset before each test
- [ ] pnpm test passes against a fresh docker compose up --build
```
