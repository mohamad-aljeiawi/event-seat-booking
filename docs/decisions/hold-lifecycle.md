# The hold lifecycle (task 02)

A hold begins `ACTIVE` and leaves it **exactly once**, to `CONFIRMED`, `EXPIRED` or `CANCELLED`, by the database clock. Both ends are in `@app/seats`, and nothing else writes `holds.status` or `hold_seats`.

- **Begin: `openHold`.** The one way a hold starts, for a user's hold and a worker's offer alike. `expires_at = now() + 10 minutes` in the same INSERT as `created_at` (R4). Each requested seat must be `FREE` in `seat_states`.
- **End: `endHold`.** One conditional UPDATE: `CONFIRMED` / `CANCELLED` only `where status = 'ACTIVE' and expires_at > now()`, `EXPIRED` only `where status = 'ACTIVE' and expires_at <= now()`, with `ended_at = expires_at` for an expiry. The row lock makes a second transaction wait and then find the hold no longer `ACTIVE`, so a confirm and an expiry cannot both win (R5); the trigger `holds_status_changes_once` refuses a second change in any case. The result says why it did not: `NOT_FOUND`, `NOT_ACTIVE`, `EXPIRED` (too late to confirm or cancel), `NOT_DUE` (too early to expire). Confirm answers `EXPIRED` as `409 HOLD_EXPIRED`; cancel answers it as `409 HOLD_NOT_ACTIVE` (owner, 2026-12-15; ASSUMPTIONS 1.4).
- Ending writes only the hold. The seats follow from `seat_states` at once (free, or held back for the queue) and the worker releases them later (`settlement-hand-off.md`). Confirm adds the booking in the same transaction.

## A hold on seats of an ended, unprocessed hold (R1)

A `FREE` seat may still be in `hold_seats` for an ended hold. `openHold` takes that claim over inside its own transaction:

1. The caller has locked the seats (`lockSeats`) and read their state after the lock.
2. The old holds are locked (`select … for update`, id order). One that is now `CONFIRMED` (a confirm that began before the expiry and committed after our read) keeps its seats: `SEAT_UNAVAILABLE`.
3. An old hold still `ACTIVE` past its expiry is marked `EXPIRED` (conditional update), and only then loses its claim on the requested seats. Its other seats stay with it for the worker.
4. The user's own `ACTIVE` hold the clock has passed is expired the same way, so R2's partial index does not count it.
5. The new hold and its claims are inserted; a claim that still collides (`on conflict do nothing` returns fewer rows) is `SEAT_UNAVAILABLE`, and `hold_seats`' primary key backs all of this.

Proven in `tests/integration/hold-lifecycle.test.ts`: 30 users taking over one claim (one wins), a confirm racing a take-over in both orders, 20 confirm-vs-expiry races.

## Lock order

Every transaction that changes seats or holds locks in this order, each level in one statement, sorted: the **user** (`lockUser`, endpoints only; `per-user-lock.md`), then **seats** (by id, `lockSeats` / `lockSeatsOfHold`), then **holds** (by id), then **waitlist entries** (by `queue_no`). Every write to `hold_seats` happens with its seats locked. A confirm or a cancel locks the user, then only its hold. No cycle is possible, so no deadlock.

A hold and a waitlist join racing in the same instant are ordered by commit: if the join commits first the seat is held back for the queue, if the hold commits first it keeps the seat (owner, 2026-12-15; ASSUMPTIONS 2.5). Neither breaks R1 or R7.

**Why:** the take-over is what lets ASSUMPTIONS 2.5 free seats "at once" without a worker, and it is the one place two holds touch the same seat, so it runs under the old hold's row lock, the same lock a confirm or an expiry takes. Every race on a hold is then decided by one row, in the database (R5), and every race on a seat by `hold_seats`' primary key and the seat locks (R1).
