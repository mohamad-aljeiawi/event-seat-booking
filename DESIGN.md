# Design

The brief's four questions. The reasoning behind each choice is in [`docs/decisions/`](docs/decisions/), linked rather than repeated.

## 1. How we prevent double booking, and why

**The schema holds R1.** `hold_seats` has the seat as its primary key: one row per seat while a hold or a booking has it (a booking is its confirmed hold). A second claim is a unique violation, whatever the code above does. Triggers stop a hold from leaving `ACTIVE` twice and booked seats from being released ([r1-in-the-schema](docs/decisions/r1-in-the-schema.md)).

**One definition of availability.** The `seat_states` view decides whether a seat is free, held, held back for the waitlist, or booked, at read time by the database clock. The seat map, a hold, the gap rule, a worker's offer and the waitlist's free count all read it. No stored status can go stale when a hold expires with nobody watching ([seat-availability](docs/decisions/seat-availability.md)).

**Every race is decided in PostgreSQL:**

- **One lock order:** user, then seats (by id), then holds (by id), then waitlist entries (join order). No cycle, so no deadlock ([hold-lifecycle](docs/decisions/hold-lifecycle.md)). A hold locks the rows it touches, so the gap rule stays true until commit. The first worker version broke this order and deadlocked; a test reproduced it ([settling-a-hold](docs/decisions/settling-a-hold.md)).
- **A per-user advisory lock**, taken first by every endpoint that touches a user's holds or waitlist entries. R2 and "no holding while waiting" span two tables that no row lock covers. Idempotency-Key lookups use the same lock ([per-user-lock](docs/decisions/per-user-lock.md)).
- **Confirm against expiry (R5)** is one conditional `UPDATE` on the hold's row: `CONFIRMED` only while `expires_at > now()`, `EXPIRED` only after. The row lock queues them; the second finds the hold no longer `ACTIVE`.
- **Exactly once (R10):** BullMQ delivers at least once. Each settlement is one transaction of conditional writes, so a retry or a crashed worker changes nothing twice. A sweep finds ended holds whose seats were never released ([settlement-hand-off](docs/decisions/settlement-hand-off.md)).

**Why the database, not the application.** Two API instances and two workers each see only their own requests. "Is the seat free? Then insert" in application code can be raced between the check and the write. Only the database sees every writer, and a primary key cannot be raced. The application still checks first so users get clear `409`s; the constraint is the guarantee. T1, T2 and both load scripts check the rows, not the responses.

## 2. What breaks first at 50,000 seats and 200,000 people

1. **The full re-read on every live connection.** Each new or reconnecting page re-reads the whole map from `seat_states` plus `/me`: about 3 MB per viewer at 50,000 seats. 200,000 such reads at sales opening, and again whenever an API instance restarts or Redis drops, take PostgreSQL down first. **Fix:** read each change once and publish the new states with a version on a Redis Stream; instances keep the map in memory (or a CDN serves it), and a reconnecting client asks for what it missed since its version. One database read per change, none per viewer.
2. **nginx connection limits.** Each stream holds two nginx connections, and the default is 1,024 per worker process: a few thousand viewers. **Fix:** raise `worker_connections` and the file limit, add API instances, later dedicated push servers.
3. **Section-wide locks in settlement.** A settlement locks every seat of its section, so in a 10,000-seat section every hold waits behind every expiry. **Fix:** lock only the released seats and the rows an offer would take, or settle each section serially, in batches.
4. **Waitlist position re-reads.** Each offer makes every viewer waiting in that section re-read `/me`: waiters × offers. **Fix:** push the new positions in the `queue` message, or throttle the re-reads.
5. **Idempotency table growth.** Records older than 24 hours are ignored but never deleted. **Fix:** a batched periodic delete, or a table partitioned by day, dropped whole.

Next in line: the PostgreSQL pools (`max_connections=200` for four processes) and a 50,000-row `/seats` response; splitting the map by section helps both.

## 3. What to monitor and alert on

**Page at once (correctness):**

- the double-booking query of the load script above 0;
- holds ended more than about 30 s ago that still have seats (`holdsAwaitingSettlement`): workers down or failing;
- a waiting entry that has fit its section's free seats for more than a few seconds (R7 stalled);
- PostgreSQL deadlocks above 0: the lock order was broken.

**Dashboards and slower alerts (health):**

- p95 and p99 latency per endpoint, and the `5xx` rate;
- the rate of each `409` and `429` code: a spike per user points to bots;
- time from `expires_at` to settlement;
- BullMQ failed and stalled jobs;
- holds found by each sweep: near 0, and a steady count means lost jobs;
- PostgreSQL lock waits and pool saturation;
- Redis reachability and pub/sub reconnects (each one makes every viewer re-read);
- open streams per instance against nginx's limit;
- the size of `idempotency_records`.

## 4. An approach we rejected: seat status as a column

The obvious design gives `seats` a `status` column that holds, confirms and expiries update. We rejected it for the `seat_states` view ([seat-availability](docs/decisions/seat-availability.md)):

- **Expiry is a time rule, not an event.** A hold expires when the database clock passes `expires_at`, whether or not a worker runs. A stored status stays `held` until a process rewrites it, so every reader would need its own "is it past `expires_at`?" check: the same rule written twice.
- **The waitlist adds a fourth state.** Released seats in a section with a queue are held back until a worker decides who gets them (ASSUMPTIONS 2.5). A column needs the workers to write that in the right order on every path, crashes included; the view derives it from whether the section has a waiting entry.
- **Two copies drift.** `hold_seats` already says who has each seat. A missed update or a crash between two writes would let a status column contradict it.

The cost is a join on every read: at 500 seats the whole map's p95 is under 15 ms in the load run. At 50,000 seats the in-memory map of point 2 takes that read off the hot path, and the view stays the single source of truth.
