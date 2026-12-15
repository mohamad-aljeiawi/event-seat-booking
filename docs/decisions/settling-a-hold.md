# Settling a hold: the workers (task 03b)

What a `settle-hold` job does, built on the hand-off contract (`settlement-hand-off.md`): `settleHold(db, holdId)` in `@app/release`. The worker app (`apps/worker/src/settle/`) only parses the job and calls it.

## One transaction, in the lock order

0. **Unlocked check.** `CONFIRMED` (final) or no such hold: nothing to do, no lock taken, so a confirmed hold's expiry job never locks a section. `ACTIVE` and not yet past `expires_at` by the database clock: `not-due`, and the job fails so BullMQ's backoff retries it (the queue's clock ran a little ahead of the database's).
1. **Seats:** `lockSeatsOfHold`: every seat of the sections where the hold still has seats. None left: settled already, nothing to do.
2. **Read** the sections' `WAITING` entries (join order) and those users' `ACTIVE` holds.
3. **Holds, by id:** `endHold(…, 'EXPIRED')` on this hold and on each waiting user's own hold the clock has passed. An offer's `openHold` would otherwise lock that user's hold after an entry it has already marked. A waiting user with a _live_ hold (ASSUMPTIONS 2.4 forbids it) is passed over, so an offer never meets R2's index.
4. `releaseSeats`: the hold's `hold_seats` rows go. Nothing released: settled already.
5. **Entries, by `queue_no`**, per section: read the section's seats (`seat_states`), then for each entry in join order, `chooseOfferSeats` (`@app/booking`, ASSUMPTIONS 2.6). No fit: skip, it keeps its place. Fit: `openHold({ waitlistEntryId })` (a normal 10-minute hold), then `WAITING → OFFERED` as a conditional update. If that update finds the entry gone (the user left after step 2), the whole transaction is thrown away and the retry no longer sees the entry. Every entry that fits gets an offer (ASSUMPTIONS 2.6). The seats nobody fits have no claim left, so `seat_states` shows them `FREE`: back on sale at commit.
6. **After commit** (`runSettleJob`): each offer's own `expire-` job (`enqueueExpiry`).

## Exactly once (R10)

BullMQ delivers at least once. The database turns that into exactly once: every write is a conditional update, a delete of rows that exist, or an insert a constraint guards, all in one transaction under the section's seat locks. A second run, or the same job on the other worker, waits on those locks, then finds the hold ended and its seats gone (step 1 or 4) and changes nothing. The schema backs it: `hold_seats`' primary key (a seat in one hold), `holds.waitlist_entry_id` unique (one offer per entry), and `holds_status_changes_once`.

| Crash                                 | What is left                                                                         | What finishes it                                                                                |
| ------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| before commit, at any step            | nothing: PostgreSQL rolls the transaction back                                       | BullMQ: a thrown job is retried; a dead process's job is stalled and run again. Else the sweep. |
| after commit, before the job is acked | the work, done                                                                       | the job runs again and changes nothing                                                          |
| after commit, before an offer's job   | an offer with no expiry job                                                          | the sweep, 5 s after the offer expires                                                          |
| no worker at all                      | the hold, ended by the clock: `seat_states` frees it, or holds it back for the queue | the startup sweep of the first worker to start                                                  |

The sweep (`sweepEndedHolds`, every 5 s and at start) adds a `recover-` job for every hold that ended 5 s ago or more and still has seats, whatever lost its job.

## Confirm against expiry (R5)

Both end the hold through `endHold`: a conditional update on the hold's row, `CONFIRMED` only `where expires_at > now()`, `EXPIRED` only `where expires_at <= now()`, both `where status = 'ACTIVE'`. The row lock queues the two, and the second finds the hold no longer `ACTIVE`. If the confirm wins, the settlement's `releaseSeats` releases nothing from a `CONFIRMED` hold (and a trigger refuses it anyway). If the expiry wins, the booking is never inserted and the seats are released in the same transaction. `now()` is each transaction's start, so a confirm that began before the expiry can still win after it: that is the same answer `seat_states` gives.

## Test seams

- `settleHold(db, holdId, { afterWrite })`: called after each write inside the transaction (`expire`, `release`, `open-offer`, `mark-offered`). T3 uses it to make a real worker process exit after its nth write (`tests/support/crashing-worker.ts`). It is a function parameter, and the worker app never passes it. No environment variable, header or endpoint reaches it, so nothing in normal running can trigger it.
- Running the expiry processing directly: tests call `settleHold`, the same function the job calls.
- A test that reads an unsettled hold pauses the running workers first (`connectWorkers().pause()`) and resumes them after. The pause is BullMQ's global pause under a **lease**: a Redis key (`settle-holds:pause-lease`) that lives `PAUSE_LEASE_MS` (5 s) and that the paused test renews every second. Every worker checks every `PAUSE_CHECK_MS` (1 s), and if it finds the queue paused with no lease, it resumes it. A killed test run therefore leaves the workers paused for at most about 6 seconds, with nothing to clean up. As further safety nets, the tests' global setup resumes the workers before and after every run, and `pnpm load` resumes them before it starts. A pause taken any other way (a bare `queue.pause()`) has no lease and is resumed within a second.

**Why:** one transaction per hold, decided by row locks and constraints, is the only thing two workers, retries and crashes cannot split. Ending every hold involved, in id order, before touching an entry keeps the lock order exact. Two settlements whose holds' owners wait in each other's section deadlocked without it (`offers.test.ts` reproduces it).
