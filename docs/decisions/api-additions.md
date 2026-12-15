# What the API adds to the brief (task 01)

All additions; nothing in the brief changes.

- `GET /events`: every event, in the `GET /events/:eventId` shape. A client finds the seeded event's id here instead of hard-coding it.
- `GET /health` answers 503 (same body) when the database or Redis is down, so Docker's health check and nginx can tell. Its body: `{ status, instance, database, redis }`.
- Every response has `X-Instance-Id`: which API instance answered. Tests use it to prove requests spread over both.
- Every error code the brief does not have is listed, with its status and when it is used, in one place only: the error table in `docs/ASSUMPTIONS.md` (section 5).
- An `INVALID_REQUEST` message says what was wrong after the code's text: `The request is not valid: the X-User-Id header is missing.`
- In `GET /me`, a booking is `{ bookingId, seatIds, bookedAt }`, and a waitlist entry's `position` is null once it no longer waits (owner, 2026-12-15; ASSUMPTIONS 2.9, 3.6).
- `DELETE /waitlist/:entryId` and `SEAT_GAP`'s `alternatives`: ASSUMPTIONS 2.10 and 1.1 (owner, 2026-12-15).
