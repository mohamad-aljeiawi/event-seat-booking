# @app/app-api

The HTTP API (NestJS). Docker Compose runs two instances behind nginx at http://localhost:8080. It holds no booking rule and no SQL: each controller reads the request, calls a server package, and returns its result.

- `src/setup.ts`: the only file that reads the environment; builds the config and the clients.
- `src/core.module.ts`: provides the config, the database, Redis and the settlement queue to every module, and closes them on shutdown.
- `src/http/`: what every request goes through: the `X-User-Id` guard, the error filter (every error becomes `{ "error": { "code", "message" } }`), body and parameter parsing with the contract's schemas.
- One folder per feature (`health/`, `events/`, `holds/`, `live/`…), each a Nest module listed in `app.module.ts`.
- `src/live/`: `GET /events/:eventId/live`, the viewer's live stream. One `LiveHub` (`@app/live`) per instance, on a Redis connection of its own; its streams end on shutdown (`docs/decisions/live-updates.md`).

Environment (`.env.example`): `PORT`, `DATABASE_URL`, `DATABASE_POOL_SIZE`, `REDIS_URL`, `INSTANCE_ID`, `CORS_ORIGIN`.

`pnpm build` bundles it into `dist/main.js` (tsup with SWC, for Nest's decorator metadata); `pnpm start` runs it.
