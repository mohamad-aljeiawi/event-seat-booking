# @app/live-client

The client side of the live stream (`GET /events/:eventId/live`, `docs/decisions/live-updates.md`), shared by the page and the tests so both connect, reconnect and catch up the same way.

Surface:

- `connectLive({ apiUrl, eventId, name }, handlers, { fetch? })`: opens the stream with `fetch` (X-User-Id is a real header: EventSource cannot send one), decodes it with `LiveDecoder`, and keeps it open: after a drop, a refusal or `LIVE_SILENCE_MS` without a byte, it reconnects with a doubling, jittered wait. Handlers: `onSync` (re-read everything once: first on every connection), `onSeats`, `onMe`, `onQueue`, `onStatus` (`connecting`, `live`, `reconnecting`). Returns the function that closes it. `fetch` is a test seam: a test passes one that can cut the connection.
- `applySeatChanges(seats, changes)`: the seat map with a `seats` message applied.
- `LiveStatus`, `LiveSource`, `LiveHandlers`, `LIVE_SILENCE_MS`.

Runs in the browser and in Node (`fetch`, `TextDecoder`, `AbortController`); no framework.
