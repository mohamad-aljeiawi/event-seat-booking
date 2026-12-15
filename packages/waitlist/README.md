# @app/waitlist

A user's place in a section's queue: joining it, leaving it, and reading it with the live position (ASSUMPTIONS 2.1 to 2.4, 2.9, 2.10).

Surface:

- `joinWaitlist(deps, { eventId, userId }, { section, count })`: `POST /events/:eventId/waitlist`. Under the per-user lock (`lockUser`); refuses `ALREADY_ON_WAITLIST`, `ACTIVE_HOLD_EXISTS`, `SEATS_AVAILABLE` (free seats counted by `seat_states`, through `readSection`). The unique index `waitlist_entries_one_waiting_per_user` backs the one-entry rule. After the commit, tells the user's live streams (`publishChanges`).
- `leaveWaitlist(deps, { entryId, userId })`: `DELETE /waitlist/:entryId`. A conditional update `WAITING → CANCELLED`; `WAITLIST_ENTRY_NOT_FOUND` or `WAITLIST_ENTRY_NOT_ACTIVE` otherwise. After the commit, announces that the section's queue moved.
- `deps` is `{ db, redis, onPublishError }` (`docs/decisions/live-updates.md`).
- `userWaitlist(db, userId)`: every entry of the user, `position` computed when read, null once it no longer waits.

Offers (`WAITING → OFFERED`) are the workers' job. All SQL is in `src/data.ts`.
