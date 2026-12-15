# @app/core-db

How the server reaches PostgreSQL: a Kysely client over a `pg` pool, migrations from a folder of plain SQL files, and the database clock. It knows no table.

Surface:

- `createDatabase<DB>({ connectionString, maxConnections, applicationName })`: a `Kysely<DB>`. The caller owns it and calls `destroy()` on shutdown.
- `migrateToLatest(db, folder)`: applies every `*.sql` file in `folder` not yet applied, in name order, in one transaction, under a lock, and records them in `schema_migrations`. Refuses a new file that sorts before one already applied.
- `databaseNow(db)`: the database's `now()`. Every time rule uses this clock, never the server's.
- `pingDatabase(db)`: `true` when a `select 1` answers.

Injected by the caller: the connection string, the pool size, the migrations folder.
