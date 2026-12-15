# @app/events

Reads the events and the seat map as one viewer sees it. Read-only: it writes nothing.

Surface:

- `listEvents(db)`: every event, in the `GET /events` shape.
- `findEvent(db, eventId)`: one event in the `GET /events/:eventId` shape, or `undefined` (also for an id that is not a UUID).
- `seatMap(db, eventId, viewerId)`: every seat of the event in the `GET /events/:eventId/seats` shape, in section, row and seat order, or `undefined` when the event does not exist. Each status comes from `seatStatusFor` in `@app/booking`, with expiry read from the database clock.

All SQL is in `src/data.ts`.
