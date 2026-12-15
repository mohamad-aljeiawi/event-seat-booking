# Ports on the host (task 01)

The API through nginx at 8080 and the page at 3000, as the brief asks. PostgreSQL (5432) and Redis (6379) are published too, because `pnpm test` and `pnpm load` run on the host and check results in the database. If those ports are taken, set `POSTGRES_PORT` / `REDIS_PORT` for compose and `DATABASE_URL` / `REDIS_URL` for the tests.
