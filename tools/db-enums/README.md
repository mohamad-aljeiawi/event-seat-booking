# db-enums

`pnpm enums`: checks that the native PostgreSQL enum types the migrations create are exactly the ones `DB_ENUMS` in `packages/database/src/enums.ts` declares, value for value and in order. It replays every migration (`create type … as enum`, `alter type … add value` and `rename value`, `drop type`) without a database. It also fails when an enum value is not UPPERCASE, or when a migration checks a column against a list of text values (`check (status in ('a', 'b'))`) instead of using an enum type. Part of `pnpm check`.
