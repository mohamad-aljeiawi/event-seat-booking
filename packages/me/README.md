# @app/me

What one user has now, for `GET /me`: the live hold (an offer included, `fromWaitlist`), the bookings as `{ bookingId, seatIds, bookedAt }`, and the waitlist entries from `@app/waitlist`. Read-only.

Surface:

- `me(db, userId)`: the `GET /me` response. A hold the clock has passed is not active, whether or not a worker has marked it yet.

All SQL is in `src/data.ts`.
