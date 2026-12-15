# @app/app-migrate

Brings the database up to date and seeds it, then exits. Docker Compose runs it once, after PostgreSQL is healthy and before the API and the workers start (`service_completed_successfully`).

It runs from source (`node src/main.ts`, Node's type stripping): it has no decorators, so it needs no build.

Environment (`.env.example`): `DATABASE_URL`.
