# Ports on the host (task 01)

The API through nginx at 8080 and the page at 3000, as the brief asks. PostgreSQL and Redis are published too, because `pnpm test` and `pnpm load` run on the host and check results in the database. They use **55432** and **56379**, not the standard 5432 and 6379: a reviewer's machine may already run PostgreSQL or Redis there, and the tests would then reach that server instead of ours (it happened on the owner's machine: `password authentication failed`). Override with `POSTGRES_PORT` / `REDIS_PORT` for compose and `DATABASE_URL` / `REDIS_URL` for the tests.
