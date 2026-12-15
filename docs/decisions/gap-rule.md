# The gap rule as one function (task 02)

ASSUMPTIONS 1.1 is `checkGaps(seats, selection)` in `@app/booking`: pure, no I/O, unit-tested in `src/gap.test.ts` (`pnpm test:unit`, part of `pnpm check`).

- Input: the state (`free` or not) of every seat in the rows the selection touches, or of the whole section to get alternatives, and the selected seats. "Free" is `seat_states.availability = 'FREE'`: held-back seats count as taken, seats of an ended hold in a section with no queue as free.
- Rule: within a row, only a maximal free run of **3 or more** that the selection touches can produce a new isolated seat; if it leaves a sub-run of exactly 1, that seat is newly isolated. This one sentence gives the pair exception (a run of 2 is never checked) and the "existing isolated seat does not block" rule (a run of 1 is never checked) for free.
- Output: `{ ok: true }`, or `{ ok: false, isolated, alternatives }` for `SEAT_GAP`.
- Alternatives: blocks of the selection's size, consecutive numbers in one row of the section, all free, that pass the rule themselves; closest first by row distance, then seat distance, from the selection's lowest seat; then lower row and number; at most 3 (`MAX_GAP_ALTERNATIVES`). Only blocks: they are the selections a user would take in one click. A selection spread over several sections gets alternatives from the section of its first seat.
- The holds task calls it after `lockSeats(tx, eventId, { rowsOf })`, so two holds that are each fine alone cannot create an isolated seat together. Alternatives are read without a lock: they are advice, re-checked when the user takes one.

**Why:** pure and in `booking` so the API, a test and the page can all use the same rule; the database state is read by the caller, under the lock.
