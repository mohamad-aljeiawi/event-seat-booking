# One definition of seat availability (task 02)

Whether a seat can be taken is decided in one place, the `seat_states` view (migration `…_seat_states.sql`), and every read and every write asks it: the seat map, a new hold (and the gap rule inside it), a worker's offer, the waitlist's free-seat count. It is derived from `hold_seats`, `holds` and `waitlist_entries` at read time by the database clock; nothing is stored.

| `seat_availability` | When                                                                               | Seat map (holder / others) |
| ------------------- | ---------------------------------------------------------------------------------- | -------------------------- |
| `FREE`              | no hold has the seat; or its hold has ended and the section has no `WAITING` entry | free / free                |
| `HELD`              | an `ACTIVE` hold has it and `now() < expires_at`                                   | mine / held                |
| `RELEASING`         | its hold has ended and the section has a `WAITING` entry: held back for the queue  | held / held                |
| `BOOKED`            | a `CONFIRMED` hold has it                                                          | booked / booked            |

- "Ended" means `EXPIRED`, `CANCELLED`, or `ACTIVE` with `expires_at <= now()`. A hold the clock has passed is ended at once, before any worker marks it (ASSUMPTIONS 2.5, R4).
- A `FREE` seat may still have a row in `hold_seats` (a _stale claim_ of an ended hold). A new hold takes it over (`hold-lifecycle.md`); no worker is needed for the seat to go back on sale.
- `RELEASING` seats are not for sale to anyone; only the worker settling their hold may release them and hand them to an offer. If the queue empties first, they turn `FREE` by themselves.
- The viewer mapping (`HELD` + holder = viewer → `mine`) is `toApi.seatStatus` in `packages/database/src/enums.ts`, the one place database values become the API's. Reads and writes go through `@app/seats`.

**Why:** a rule written twice drifts. With the API, two workers and four agents writing code in parallel, one SQL definition that every query reads is the only way the map, a hold and an offer agree. A view instead of a stored status: nothing to keep in step, so nothing can go stale when a hold expires with no one watching.
