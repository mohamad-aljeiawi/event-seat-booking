# @app/contracts

The wire contract between the API and its clients (the web page, the tests, the load script): request and response schemas for every endpoint, the error codes with their HTTP status, the error body, and the header names. Every shape here follows `docs/TASK.md` section 4 exactly; additions come from `docs/ASSUMPTIONS.md`.

Surface, one file per area:

- `headers.ts`: header names; `encodeUserId` (what the page sends: the name as percent-encoded UTF-8) and `decodeUserId` (what the API reads: decode, then 1 to 50 characters, no control characters); `userIdSchema` for a decoded id.
- `errors.ts`: `ERROR_STATUS` (code → HTTP status), `ErrorCode`, `ErrorDetails`, `errorBodySchema`, `AppError` (a code and its details; the text comes from `@app/i18n`).
- `events.ts`: seat id and section shapes, `GET /events`, `GET /events/:eventId`, `GET /events/:eventId/seats`.
- `holds.ts`: `POST /events/:eventId/holds`, `POST /holds/:holdId/confirm`.
- `waitlist.ts`: `POST /events/:eventId/waitlist`.
- `me.ts`: `GET /me`.
- `health.ts`: `GET /health`.
- `live.ts`: `GET /events/:eventId/live`, the live stream (an addition, ASSUMPTIONS 4): its messages (`sync`, `seats`, `me`, `queue`), `encodeLiveMessage` for the server, `LiveDecoder` for a client, `LIVE_HEARTBEAT_MS`.

A schema here checks shape only. Whether a seat exists, is free, or may be held is decided on the server.
