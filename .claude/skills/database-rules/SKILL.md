---
name: database-rules
description: Rules for PostgreSQL work in this repo, covering migrations, the schema's integrity guarantees (R1, R2, R5, R7), enum types, transactions and locking, and the database clock. Use before writing or reviewing a migration, a query, a transaction, any SQL in a package's src/data.ts, or any rule that depends on time or concurrency.
paths:
  - 'packages/database/**'
  - 'packages/*/src/data.ts'
---

# Database rules

## Critical rules

1. **Migrations only.** Every table, column, index, type and trigger comes from a file in `packages/database/migrations/`. Nothing creates or changes a table on its own.
2. **Never edit a committed migration.** A change is a new file `<YYYYMMDDHHMMSS>_<what>.sql`, timestamped in UTC when you write it. Plain SQL, readable by a reviewer.
3. **The database clock only.** Expiry, windows and ages are compared and written with `now()` in SQL (`expires_at = now() + make_interval(mins => 10)`, `where expires_at <= now()`). Never pass `new Date()` from a server.
4. **The schema guarantees R1.** Never weaken or bypass these (marked `[R1]`, `[R2]`, `[R5]`, `[R7]` in the migration):
   - `hold_seats.seat_id` is the primary key: a seat is in at most one hold at a time, and a booking is its confirmed hold's seats, so never in a hold and a booking. A second claim fails with `23505` (unique violation): catch it and answer `SEAT_UNAVAILABLE`.
   - `holds_one_active_per_user`: one `ACTIVE` hold per user per event (R2).
   - `holds_status_changes_once` (trigger): a hold leaves `ACTIVE` once, then never changes (R5).
   - `bookings_hold_is_confirmed` (foreign key to `(id, 'CONFIRMED')`) and `hold_seats_keep_booked` (trigger): a booking exists only for a confirmed hold, and its seats are never released.
   - `holds.waitlist_entry_id` is unique: one offer per waitlist entry (R7).
   - `waitlist_entries_one_waiting_per_user`: one waiting entry per user per event (ASSUMPTIONS 2.2).
5. **Enums are native and UPPERCASE.** A column with a fixed set of values is a PostgreSQL enum type (`create type … as enum ('A', 'B')`), never text with a CHECK list. Add a value with `alter type … add value`, in a new migration, and add it to `DB_ENUMS` and `toApi` in `packages/database/src/enums.ts` in the same commit. `pnpm enums` fails otherwise. The API's lowercase values come only from `toApi`.
6. **`holds.seat_ids` is a record, never a claim.** Write it in the INSERT that creates the hold (the public ids, `B-4-7`); the database refuses any later change. It keeps the seats an ended hold had, for support and debugging. No rule, query or check may read it to decide availability or ownership: that is `hold_seats` only. Releasing a hold writes the status and deletes its `hold_seats` rows, nothing else.
7. **One definition of availability, derived, never stored.** Whether a seat can be taken is the `seat_states` view (`FREE`, `HELD`, `RELEASING`, `BOOKED`, by `now()`), and every read and write asks it, through `@app/seats`. Never decide it again in another query, and never add a status column to `seats`. The status a viewer sees (`free`, `held`, `booked`, `mine`) is `toApi.seatStatus` (docs/decisions/seat-availability.md).
8. **One hold lifecycle.** A hold begins only through `openHold` and leaves `ACTIVE` only through `endHold` (a conditional update by the clock), both in `@app/seats`. Nothing else writes `holds.status` or `hold_seats`; `releaseSeats` deletes an ended hold's claims (docs/decisions/hold-lifecycle.md).

## The data model

| Table                 | Key                                | Holds                                                                                                                      |
| --------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `events`              | `id`                               | name, `starts_at` (UTC), IANA `timezone`                                                                                   |
| `sections`            | `(event_id, code)`                 | the event's sections                                                                                                       |
| `seats`               | `id`; unique `(event_id, label)`   | section, `row_no`, `seat_no`; `label` (`B-4-7`) is a generated column                                                      |
| `holds`               | `id`                               | user, `status hold_status`, `created_at`, `expires_at`, `ended_at`, `waitlist_entry_id` (offers), `seat_ids` (record only) |
| `hold_seats`          | `seat_id`                          | which hold has the seat right now                                                                                          |
| `bookings`            | `id`; unique `hold_id`             | the confirmed hold it came from                                                                                            |
| `booking_seats`       | view                               | `bookings ⋈ hold_seats`                                                                                                    |
| `seat_states`         | view                               | every seat's `availability` now, and the hold (`hold_id`, `holder_id`) in `hold_seats` for it                              |
| `waitlist_entries`    | `id`; `queue_no` is the join order | user, section, `seat_count`, `status waitlist_status`                                                                      |
| `idempotency_records` | `(user_id, key)`                   | request hash, the first response's status and body                                                                         |

A `hold_seats` row lives from the hold until its seats are released. An `ACTIVE` hold past `expires_at` is already ended for every rule (R4, R5), before anything marks it `EXPIRED`. Once a hold has ended, its rows stay until a worker releases them (`settle-hold`, docs/decisions/settlement-hand-off.md), but `seat_states` already shows the seats `FREE` when the section has no waiting entry (a new hold takes the stale claim over, under the old hold's row lock) or `RELEASING` (held back for the queue) when it has one (ASSUMPTIONS 2.5). A confirmed hold's rows stay for good. `openHold` expires the user's own hold the clock has passed, so R2's index does not count it.

## Transactions and concurrency

- One request or one job = one transaction. If it fails halfway, nothing is left behind, so a retry is safe.
- Decide races in the database: a conditional update (`update holds set status = 'CONFIRMED' … where id = $1 and status = 'ACTIVE' and expires_at > now()`, then check the row count), `select … for update` on the rows a rule reads (the seats of the affected rows for the gap rule; the hold for confirm, cancel and expiry), and the constraints above.
- **Lock order:** the user (`lockUser`), then seats (by `id`, `lockSeats`), then holds (by `id`), then waitlist entries (by `queue_no`), each level in one statement. Every write to `hold_seats` happens with its seats locked. A confirm or a cancel locks the user, then only its hold.
- **The per-user lock:** every endpoint transaction that checks or changes a user's holds or waitlist entries (create, confirm and cancel a hold; join and leave the waitlist) calls `lockUser(tx, userId)` from `@app/seats` first. Workers never take it (docs/decisions/per-user-lock.md).
- Kysely: `db.transaction().execute(async (tx) => …)`; raw SQL with the `sql` tag when the builder gets in the way. All SQL of a package in its `src/data.ts`.
- `pg` returns `bigint` as a string: prefer `integer` keys.

## Checklist

```
- [ ] New migration file, never an edited one; plain SQL; UTC timestamp name
- [ ] Integrity guarantees untouched; a new one marked [Rn] with a one-line why
- [ ] New fixed set of values = native UPPERCASE enum + DB_ENUMS + toApi (pnpm enums passes)
- [ ] Time from now(); no server clock
- [ ] Availability from seat_states; holds begin and end only through @app/seats; locks in the order above
- [ ] One transaction per unit of work; races decided by the database
- [ ] Table types in packages/database/src/schema.ts updated
- [ ] docker compose down -v && docker compose up --build applies it from scratch
```
