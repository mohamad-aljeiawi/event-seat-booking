# @app/live

The live streams of one API instance (`GET /events/:eventId/live`, `docs/decisions/live-updates.md`): it hears every change on `CHANGES_CHANNEL` from any process, reads the changed seats again from `seat_states`, and writes each viewer the statuses as that viewer sees them (`mine` included).

Surface:

- `LiveHub(db, onError)`: one per API instance.
  - `listen(subscriber)`: subscribes a Redis connection of its own to `CHANGES_CHANNEL` and starts the heartbeat (`LIVE_HEARTBEAT_MS`). When that connection comes back after a loss, every viewer gets `sync`.
  - `join(eventId, viewer)`: adds a stream and sends it `sync`; returns the function that removes it. A `Viewer` is `{ userId, write(frame), end() }`; `write` returning false (a client that does not keep up) ends the stream.
  - `close()`: ends every stream, on shutdown.

Seat reads run one at a time and cover every seat named since the last read, so many changes cost one read per instance, and a viewer's last frame for a seat is never older than the last change announced for it. All SQL is in `@app/seats` (`readSeats`).
