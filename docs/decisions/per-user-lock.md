# The per-user lock (owner, 2026-12-15)

`lockUser(tx, userId)` in `@app/seats`: a transaction-level PostgreSQL advisory lock on the user (`pg_advisory_xact_lock(1, hashtext(userId))`), released when the transaction commits or rolls back.

- **Who takes it:** every endpoint transaction that checks or changes a user's holds or waitlist entries: `POST /events/:eventId/holds`, `POST /holds/:holdId/confirm`, `DELETE /holds/:holdId`, `POST /events/:eventId/waitlist`, `DELETE /waitlist/:entryId`. Inside the feature package's transaction, **first**, before `lockSeats`. The feature tasks only call it.
- **What it gives:** one user's requests run one after the other, so what a request checked about the user (ASSUMPTIONS 2.4: no hold while waiting, no joining while holding; R2) is still true when it commits. Without it, a hold and a join sent together could both pass their checks.
- **Per user, across events:** confirm, cancel and leaving the waitlist know the user before they know the event. Two different users whose ids hash alike just wait for each other briefly; correctness never depends on the hash.
- **The lock order** is now: user, then seats (by id), then holds (by id), then waitlist entries (by `queue_no`).
- **The workers do not take it.** A worker learns whose entry gets an offer only after it has locked the section's seats, and taking the user's lock then would break the order (a deadlock with an endpoint that holds the user and waits for the seats). The worker does not need it: the entry's row lock and conditional update (`WAITING` → `OFFERED`) and R2's unique index decide every race between an offer and that user's own requests, and an endpoint that commits after the offer sees it.

**Why:** a user's state is spread over two tables (holds and waitlist entries), so no single row lock or constraint covers a rule between them. An advisory lock keyed by the user covers exactly that, costs nothing for other users, and needs no table.
