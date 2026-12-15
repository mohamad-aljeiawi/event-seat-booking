# What the API adds to the brief (task 01)

All additions; nothing in the brief changes.

- `GET /events`: every event, in the `GET /events/:eventId` shape. A client finds the seeded event's id here instead of hard-coding it.
- `GET /health` answers 503 (same body) when the database or Redis is down, so Docker's health check and nginx can tell. Its body: `{ status, instance, database, redis }`.
- Every response has `X-Instance-Id`: which API instance answered. Tests use it to prove requests spread over both.
- Error codes beyond the brief and ASSUMPTIONS: `NOT_FOUND` (unknown route), `EVENT_NOT_FOUND`, `WAITLIST_ENTRY_NOT_FOUND`, `INTERNAL_ERROR`. An event id that is not a UUID is `EVENT_NOT_FOUND`, not `INVALID_REQUEST`.
- An `INVALID_REQUEST` message says what was wrong after the code's text: `The request is not valid: the X-User-Id header is missing.`
- In `GET /me`, a booking is `{ bookingId, seatIds, bookedAt }`, and a waitlist entry's `position` is null once it no longer waits.
