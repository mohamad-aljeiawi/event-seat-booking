# The gap rule as one function (task 02)

ASSUMPTIONS 1.1 is `checkGaps(seats, selection)` in `@app/booking`: pure, no I/O, unit-tested in `src/gap.test.ts` (`pnpm test:unit`, part of `pnpm check`).

- Input: the state (`free` or not) of every seat in the rows the selection touches, and the selected seats. "Free" is `seat_states.availability = 'FREE'`: held-back seats count as taken, seats of an ended hold in a section with no queue as free.
- Rule: within a row, only a maximal free run of **3 or more** that the selection touches can produce a new isolated seat; if it leaves a sub-run of exactly 1, that seat is newly isolated. This one sentence gives the pair exception (a run of 2 is never checked) and the "existing isolated seat does not block" rule (a run of 1 is never checked) for free.
- Output: `{ ok: true }`, or `{ ok: false, isolated, alternatives }` for `SEAT_GAP`.
- Alternatives (owner, 2026-12-15; ASSUMPTIONS 1.1): for **each row that breaks the rule**, in section and row order, up to 3 (`MAX_GAP_ALTERNATIVES`) blocks in **that same row**: consecutive numbers, as many seats as the selection takes in that row, all free, passing the rule themselves; closest to the selection's lowest seat in the row first, then the lower number. They stay one flat list of blocks (the `alternatives` shape is unchanged); each block's seat ids name its row. Only blocks: they are what a user takes in one click.
- The holds task calls it after `lockSeats(tx, eventId, { rowsOf })`, so two holds that are each fine alone cannot create an isolated seat together. The alternatives come from the same locked rows, and are re-checked like any selection when the user takes one.

**Why:** pure and in `booking` so the API, a test and the page can all use the same rule; the database state is read by the caller, under the lock.
