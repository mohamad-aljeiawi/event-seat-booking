# @app/database

The booking database's schema: its migrations, its table types and its seed. It holds no feature query; those live in the server package that owns the feature.

Surface:

- `DB_ENUMS`, `HoldStatus`, `WaitlistStatus`: the native enum types, in UPPERCASE as the database stores them. `pnpm enums` fails if they differ from the migrations.
- `toApi`: the one place a database enum value becomes the API's lowercase value.
- `Database`, `Db` (`Kysely<Database>`) and one type per table. Keep them in step with the migrations by hand: a new column is a new migration plus its line here.
- `migrate(db)`: applies `migrations/*.sql` (see `@app/core-db`).
- `seed(db)`: creates the "Summer Concert" event and its 500 free seats. Running it again changes nothing.
- `SEEDED_EVENT`: what the seed creates.

`migrations/` holds plain SQL, one file per change, named `<YYYYMMDDHHMMSS>_<what>.sql` in UTC. A committed migration is never edited: a change is a new file. The integrity rules the database enforces are marked `[R1]`, `[R2]`, `[R5]`, `[R7]` in the files.
