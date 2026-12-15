# @app/booking

The booking rules, as pure functions shared by the API and the workers: no database, no clock, no I/O. A rule that needs the time or the database state receives it as a parameter, read from the database by the caller.

Surface:

- `HOLD_TTL_MINUTES`: a hold lasts 10 minutes (R4). The database adds it to its own `now()`.
- `HOLD_STATUSES`, `HoldStatus`; `WAITLIST_STATUSES`.
- `formatSeatId`, `parseSeatId`: `B-4-7` ⇄ `{ section, row, number }`.
- `seatStatusFor(claim, viewerId, sectionHasWaitingEntries)`: how one viewer sees one seat (`free`, `held`, `booked`, `mine`), including ASSUMPTIONS 2.5 (released seats of a section with a queue are not free until a worker has handled them).
