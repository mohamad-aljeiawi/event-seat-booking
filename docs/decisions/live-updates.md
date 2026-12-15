# Live updates: server-sent events over `fetch`, carried between processes by Redis (task 04)

The page learns of every seat change by server push, not by polling (ASSUMPTIONS 4).

## Transport: `GET /events/:eventId/live`, read with `fetch`

The stream is `text/event-stream` (server-sent events), and the page reads it with `fetch` and a stream reader, **not** with the browser's `EventSource`. `EventSource` cannot send a custom header, and every request must carry `X-User-Id` (the brief; ASSUMPTIONS 3.4). With `fetch`, `X-User-Id: encodeUserId(name)` is a real header, exactly as on every other request, and goes through the same `UserIdGuard`. The user id never goes in the URL.

- A WebSocket was rejected for the same reason (the browser's `WebSocket` cannot send headers either), and because the page only listens: one direction is all it needs, and SSE is plain HTTP that nginx, CORS and the guard already handle.
- A query parameter or a cookie carrying the user id was rejected: the brief names the header.

The messages (`packages/contracts/src/live.ts`):

| Event   | Data                              | The page                                                        |
| ------- | --------------------------------- | --------------------------------------------------------------- |
| `sync`  | `{}`                              | re-reads the seat map and `GET /me` once                        |
| `seats` | `{ seats: [{ seatId, status }] }` | applies the statuses; each is the viewer's own, `mine` included |
| `me`    | `{}`                              | re-reads `GET /me` (its hold, an offer, its waitlist entries)   |
| `queue` | `{ section }`                     | re-reads `GET /me` if it waits in that section (its position)   |

A comment line (`:`) every `LIVE_HEARTBEAT_MS` (15 s) keeps an idle stream from looking dead to a proxy or to the client.

## From a commit to every page

1. **Publish after the commit.** Whatever changes seats, holds or entries publishes one message on the Redis channel `live:changes` (`@app/changes`) after its transaction commits: the hold endpoints (create, confirm, cancel), the waitlist endpoints (join, leave), and each settle job on either worker (the expiry or cancel it settles, the seats it releases, every offer it makes). The message **names** what changed (seat ids, user ids, sections), never a state.
2. **Every API instance hears it** (`@app/live`, one `LiveHub` per instance on a Redis connection of its own). It reads the named seats again from `seat_states`, one read at a time covering everything named since the last read, and writes each viewer of the event the statuses as that viewer sees them (`toApi.seatStatus`, so `mine` for the holder and `held` for everyone else). The holder ids stay on the server.
3. `me` goes only to the streams of the users named; `queue` to every viewer of the event.

**Why names and not states.** A read starts after the message that triggered it arrived, so after the commit it announces. Two changes to one seat can be announced out of order (an API instance and a worker, a few milliseconds apart), but the last frame a viewer gets for a seat comes from a read made after the last announcement: never older than the database. A message that carried the state would let a late one overwrite a newer one. And under load, many changes cost one read per instance, however many viewers watch.

## Nothing missed

- **Every (re)connection starts with `sync`**, sent after the stream is registered: the page re-reads the full map once, and whatever changed while it was disconnected is in that read. Changes that arrive during the read are applied on top of it when it lands, since the read may predate them.
- **The page reconnects by itself** (`@app/live-client`): after a drop, a refused request, or 45 s without a byte (three missed heartbeats), it waits 0.5 s, doubling to at most 30 s, with jitter so a restarted instance's viewers do not all return in the same instant. While it is disconnected it shows "Reconnecting…".
- **Pub/sub keeps nothing**, so when an instance's subscriber connection to Redis comes back after a loss, the instance sends `sync` to every viewer. A changed seat it fails to read sends `sync` to that event's viewers too.
- **A client that does not keep up** (more than 1 MiB unsent) has its stream ended; it reconnects and re-reads.
- **On shutdown** an instance ends its streams first, so the clients move to the other instance at once.

## Known limit: a publish lost after its commit (owner, 2026-12-15)

The publish runs after the commit, outside the transaction, so a change can commit and never be announced. Open pages then show the seats as they were until the seat's next change or the page's next reconnection. Accepted for now:

- **It is display only.** The database still decides every seat: a page that shows a taken seat as free gets `409 SEAT_UNAVAILABLE` when it tries to hold it, and R1 is untouched.
- **The window is a process that dies between its commit and its publish.** Redis being down is caught up already: no hold can be created then (the rate limit runs on Redis, before the hold's transaction or inside it) and no worker runs (BullMQ is on Redis). Confirm, cancel, and joining or leaving the waitlist use no Redis before they commit, so they can still commit and lose their announcement, but every API instance's subscriber lost Redis too, and when it is back it sends `sync` to all its viewers, who re-read everything.
- **Nothing sweeps it**, unlike the hand-off to the workers (`settlement-hand-off.md`), whose lost jobs the sweep recovers.

**The fix: a transactional outbox.** Each transaction inserts its change into an outbox table in the same commit, and a relay publishes the rows and marks them sent. A change is then announced if and only if it committed, at least once. Listeners already re-read the named seats, so a repeated announcement does no harm. PostgreSQL's logical replication as the source of changes is the alternative with no table.

## nginx

`proxy_buffering off`, `proxy_http_version 1.1` with keep-alive, and `proxy_read_timeout 1h` (already in `infra/nginx/nginx.conf`); the API also sends `X-Accel-Buffering: no` and `Cache-Control: no-cache, no-transform`. The heartbeat is far inside the read timeout, so an idle stream is never cut. Round robin spreads streams over both instances; a stream and the requests of the same page may land on different instances, which is the point of Redis.

## The clock

No time rule changed. A hold whose expiry passes is free (or held back for the queue) in `seat_states` at once, by the database clock; the page hears of it when a worker settles it, which its delayed job does at the expiry (measured: tens of milliseconds after). If every worker is down, open pages show such seats `held` until a worker settles them or the page reconnects: the same window the sweep already has.

**Why:** push makes the cost of live updates grow with the number of changes rather than with viewers × poll rate (ASSUMPTIONS 4), and a `fetch` stream is the one browser push transport that can carry X-User-Id as a header.
