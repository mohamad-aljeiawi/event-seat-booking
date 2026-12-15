# @app/settlement

The contract between the code that ends a hold and the workers that release its seats (`docs/decisions/settlement-hand-off.md`). It defines the queue and its jobs and the recovery query; the workers implement what a job does.

Surface:

- `SETTLEMENT_QUEUE`, `SETTLE_JOB` (payload `settleJobSchema`: `{ holdId }`), `SWEEP_JOB`, `SWEEP_SCHEDULER_ID`, `SWEEP_EVERY_MS`, `SETTLE_JOB_OPTIONS`.
- `settleJobId(reason, holdId)`: `expire-<holdId>`, `cancel-<holdId>`, `recover-<holdId>`.
- `createSettlementQueue(connection)`: the BullMQ queue.
- `enqueueExpiry(queue, db, holdId)`: after a hold is created; delayed until its expiry by the database clock.
- `enqueueSettle(queue, 'cancel' | 'recover', holdId)`: after a cancel; from the sweep.
- `holdsAwaitingSettlement(db, limit?)`: holds that ended `SWEEP_GRACE_SECONDS` ago or more and still have seats in `hold_seats`.
- `expiryDelayMs(db, holdId)`: what a job that ran early still has to wait.
- `pauseSettlement(queue, redis)`, `renewPause(redis)`, `resumeSettlement(queue, redis)`: pause every worker under a lease of `PAUSE_LEASE_MS`, renewed by whoever paused; `resumeUnleasedPause(queue, redis)`: what each worker runs every `PAUSE_CHECK_MS`, so a pause never outlives its lease.

All SQL is in `src/data.ts`.
