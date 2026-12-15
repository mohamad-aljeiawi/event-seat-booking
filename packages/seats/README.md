# @app/seats

Who has each seat now, and how a hold takes seats and leaves ACTIVE: the one definition every read and every write uses, so the API and the workers can never disagree (`docs/decisions/seat-availability.md`, `docs/decisions/hold-lifecycle.md`).

Surface:

- `seatMap(db, eventId, viewerId)`: `GET /events/:eventId/seats`, from the `seat_states` view; the viewer mapping is `toApi.seatStatus` in `@app/database`.
- `readSection(db, eventId, section)`: a section's seats, unlocked (an offer's search, counts).
- `readSeats(db, eventId, seatIds)`: these seats, unlocked (the live stream reads what changed).
- `lockUser(tx, userId)`: the per-user lock, taken first by every transaction that checks or changes a user's holds or waitlist entries (`docs/decisions/per-user-lock.md`).
- `lockSeats(tx, eventId, { rowsOf } | { sections })`, `lockSeatsOfHold(tx, holdId)`: lock seats in id order, then read their state. Every write to `hold_seats` happens with its seats locked this way.
- `openHold(tx, { eventId, userId, seats, waitlistEntryId? })`: the one way a hold begins (a user's hold and an offer). Takes over the claims of ended holds, expires the user's own hold the clock has passed, expires `HOLD_TTL_MINUTES` later by the database clock. Throws `SEAT_UNAVAILABLE` or `ACTIVE_HOLD_EXISTS`.
- `endHold(tx, { holdId, userId? }, 'CONFIRMED' | 'CANCELLED' | 'EXPIRED')`: the one way a hold leaves ACTIVE (R5), as a conditional update by the database clock. Returns `{ ok }` or the reason it did not.
- `releaseSeats(tx, holdId)`: deletes an ended hold's remaining claims, returning their seat ids.

The gap rule itself is pure, in `@app/booking` (`checkGaps`); a `SeatRecord` is the `SeatState` it reads. All SQL is in `src/data.ts`.
