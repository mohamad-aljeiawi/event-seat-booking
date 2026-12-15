# The order of a hold request's checks: every 400 before any 409 (owner, 2026-12-15)

`POST /events/:eventId/holds` checks, after the rate limit (R8) and in this order:

1. `404 EVENT_NOT_FOUND`: no such event.
2. `400 INVALID_REQUEST`: the body (no seats, more than 6, duplicates, a malformed id).
3. `400 INVALID_REQUEST`: a seat id the event does not have.
4. `409 ON_WAITLIST` (ASSUMPTIONS 2.4).
5. `409 ACTIVE_HOLD_EXISTS` (R2).
6. `409 SEAT_UNAVAILABLE` (R3), under the seat locks.
7. `409 SEAT_GAP` (ASSUMPTIONS 1.1), under the same locks.

The unknown-seat check reads `seats` before any lock: seats never change, so no lock is needed to know they exist.

**Why:** a request that is wrong in itself says so first. Whatever the user's state or the seats', a malformed request is never answered with a conflict that would hide its real fault.
