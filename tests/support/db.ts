import { createDatabase } from '@app/core-db';
import type { Database, Db } from '@app/database';
import { sql } from 'kysely';

import { env } from './env.ts';

/** A direct connection, for checking results in the database rather than from responses. */
export function openDatabase(): Db {
  return createDatabase<Database>({
    connectionString: env.databaseUrl,
    maxConnections: 4,
    applicationName: 'tests',
  });
}

/** Removes every hold, booking, waitlist entry and idempotency record; keeps the event and seats. */
export async function resetBookingState(db: Db): Promise<void> {
  await sql`truncate hold_seats, bookings, holds, waitlist_entries, idempotency_records`.execute(
    db,
  );
}
