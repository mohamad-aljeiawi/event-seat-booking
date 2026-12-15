# @app/events

Reads the events. Read-only: it writes nothing. The seat map is `@app/seats`.

Surface:

- `listEvents(db)`: every event, in the `GET /events` shape.
- `findEvent(db, eventId)`: one event in the `GET /events/:eventId` shape, or `undefined` (also for an id that is not a UUID).

All SQL is in `src/data.ts`.
