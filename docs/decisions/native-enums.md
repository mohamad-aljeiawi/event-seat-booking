# Fixed sets of values are native PostgreSQL enums, UPPERCASE (owner, 2026-12-15)

- Every column with a fixed set of values (hold status, waitlist entry status, any future one) is a native enum type created in a migration, with UPPERCASE values (`ACTIVE`, `CONFIRMED`, `EXPIRED`, `CANCELLED`; `WAITING`, `OFFERED`, `CANCELLED`). Never free text, never a CHECK list, never the application alone.
- The database enum is the source of truth. `DB_ENUMS` in `packages/database/src/enums.ts` is the only TypeScript copy; `pnpm enums` (part of `pnpm check`) fails if it and the migrations drift apart.
- The API returns the brief's lowercase values. The mapping lives in one place only: `toApi` in `packages/database/src/enums.ts`.
- The seat status a user sees (free, held, booked, mine) is derived from holds and bookings at read time. It is never a column.
