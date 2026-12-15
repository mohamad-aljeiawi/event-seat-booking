# The hand-off from "a hold ended" to the workers (task 02)

The contract is `@app/settlement`; the workers task implements the job. The database is the truth and the outbox: a hold that has ended (by status or by the clock) and still has rows in `hold_seats` is unfinished work, whether a job exists or not. A job only says "look at this hold now".

**Queue** `settle-holds`, **job** `settle-hold`, payload `{ holdId }` (`settleJobSchema`). Options: 5 attempts with exponential backoff, removed when completed or failed (the id is then free for the sweep to add again).

| When                    | Who                                                      | Job id                                                             |
| ----------------------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| a hold is created       | the API, after its transaction commits (`enqueueExpiry`) | `expire-<holdId>`, delayed to `expires_at` by the database clock   |
| a hold is cancelled     | the API, after its transaction commits (`enqueueSettle`) | `cancel-<holdId>`, now                                             |
| every 5 s, and at start | the sweep (a BullMQ job scheduler, `sweep-ended-holds`)  | `recover-<holdId>` for each hold `holdsAwaitingSettlement` returns |

Confirm enqueues nothing: an `expire-` job that finds the hold `CONFIRMED` does nothing.

**What the API does on cancel:** `endHold(…, 'CANCELLED')` in its transaction, commit, then `enqueueSettle('cancel')`. The seats are already free (no queue) or held back (queue) through `seat_states`; R6's "released at once" holds before any worker runs.

**What a settle job does** (the workers task), in **one transaction**:

1. `lockSeatsOfHold` (every seat of the sections where the hold still has seats).
2. `endHold(…, 'EXPIRED')` if still `ACTIVE`; `NOT_DUE` (the queue's clock ran ahead of the database's) → wait `expiryDelayMs` more, or leave it to the sweep.
3. If the hold is `EXPIRED` or `CANCELLED`: `releaseSeats`, then R7 in that section: lock the `WAITING` entries in `queue_no` order, offer the first that fits with `openHold({ waitlistEntryId })` (a new 10-minute hold), mark it `OFFERED`, and enqueue the offer's own `expire-` job after commit.

Every step is a conditional update, a row lock or a unique constraint, so a second job for the same hold, or the same job retried after a crash, changes nothing: the work happens once (R10). A crash mid-transaction rolls back; BullMQ's stalled-job check or the sweep runs it again.

**Recovery:** `holdsAwaitingSettlement` returns holds that ended `SWEEP_GRACE_SECONDS` (5) ago or more and still have seats in `hold_seats`, oldest first, driven from `hold_seats` (never larger than the venue). Whatever is lost (the API crashed before enqueueing, Redis lost its data, a job failed five times), the seats of a section with a queue are held back for at most about 10 seconds beyond their expiry while a worker runs. In a section without a queue they never wait for a worker at all. If every worker is down, they stay held back until one starts; its startup sweep picks them up.

**Why:** BullMQ delivers at least once, and an enqueue after a commit can be lost. Making the database the record of unfinished work, and each job one idempotent transaction, turns "at least once" plus a sweep into "exactly once, eventually", with no two-phase commit and no outbox table (the `hold_seats` rows of an ended hold are the outbox).
