import { Kysely, PostgresDialect, sql } from 'kysely';
import pg from 'pg';

export interface DatabaseOptions {
  connectionString: string;
  /** Pool size for this process. */
  maxConnections: number;
  /** Shown in `pg_stat_activity`, to tell processes apart. */
  applicationName: string;
}

export function createDatabase<DB>(options: DatabaseOptions): Kysely<DB> {
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    max: options.maxConnections,
    application_name: options.applicationName,
  });
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });
}

/** The database clock. Time rules read this, never `Date.now()` on the server. */
export async function databaseNow(db: Kysely<unknown>): Promise<Date> {
  const { rows } = await sql<{ now: Date }>`select now() as now`.execute(db);
  const now = rows[0]?.now;
  if (now === undefined) throw new Error('select now() returned no row');
  return now;
}

export async function pingDatabase(db: Kysely<unknown>): Promise<boolean> {
  try {
    await sql`select 1`.execute(db);
    return true;
  } catch {
    return false;
  }
}
