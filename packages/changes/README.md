# @app/changes

The hand-off from a committed change to the live stream: every process that changes seats, holds or waitlist entries (both API instances, both workers) publishes what it changed on one Redis channel, and every API instance hears it (`docs/decisions/live-updates.md`).

Surface:

- `CHANGES_CHANNEL`: the Redis pub/sub channel.
- `publishChanges(redis, { eventId, seatIds?, userIds?, sections? })`: after the commit. Names what changed (seats to read again, users whose own state changed, sections whose queue moved), never a state. Publishes nothing when nothing is named.
- `parseChanges(message)`, `changesSchema`, `Changes`: for the listener (`@app/live`).
