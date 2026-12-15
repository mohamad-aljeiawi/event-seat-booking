# @app/booking

The booking rules, as pure functions shared by the API and the workers: no database, no clock, no I/O. A rule that needs the time or the database state receives it as a parameter, read from the database by the caller.

Surface:

- `HOLD_TTL_MINUTES`: a hold lasts 10 minutes (R4). The database adds it to its own `now()`.
- `formatSeatId`, `parseSeatId`: `B-4-7` ⇄ `{ section, row, number }`.
- `checkGaps(seats, selection)`: the gap rule (ASSUMPTIONS 1.1). Given the state of the rows a selection touches (the whole section, for alternatives) and the selected seats, says whether the selection leaves a new isolated seat, which ones, and up to `MAX_GAP_ALTERNATIVES` selections of the same size that pass. Unit tests: `src/gap.test.ts` (`pnpm test:unit`).
- `seatStatusFor(claim, viewerId, sectionHasWaitingEntries)`: how one viewer sees one seat (`free`, `held`, `booked`, `mine`), including ASSUMPTIONS 2.5 (released seats of a section with a queue are not free until a worker has handled them). The status is derived at read time, never stored. The claim is plain facts (`booked`, `live`), so this package never names a database status: those live in `@app/database` only.
