# @app/release

What a worker does with a hold that has ended: one transaction that expires it, releases its seats and offers them down the waitlist (R4 to R7, R10; `docs/decisions/settlement-hand-off.md`, `docs/decisions/settling-a-hold.md`).

Surface:

- `settleHold(db, holdId, options?)`: the settlement itself. `{ status: 'not-due' }` while the database clock has not reached the expiry; otherwise `{ status: 'done', released, offers }`, with nothing released when there was nothing left to do. Safe to repeat and to run on two workers at once. `options.afterWrite` is a test seam (T3): called after each write inside the transaction; the worker never passes it.
- `runSettleJob({ db, queue, redis, onPublishError }, holdId)`: a `settle-hold` job: `settleHold`, then announces what changed to the live streams (the seats released and offered, the hold's owner and each offered user, the sections whose queue moved; `docs/decisions/live-updates.md`), then each new offer's own expiry job.
- `sweepEndedHolds(db, queue)`: the recovery path: a `recover-` job for each hold `holdsAwaitingSettlement` returns.

Which seats an offer gets is pure, in `@app/booking` (`chooseOfferSeats`). Seats are taken, ended and released only through `@app/seats`. All SQL is in `src/data.ts`.
