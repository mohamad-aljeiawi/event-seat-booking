import type { Db } from '@app/database';
import { sql } from 'kysely';

/**
 * Milliseconds from now until the hold's expiry, by the database clock; 0 once it has passed.
 * Undefined when no such hold exists.
 */
export async function selectExpiryDelay(db: Db, holdId: string): Promise<number | undefined> {
  const { rows } = await sql<{ delay_ms: number }>`
    select greatest(0, ceil(extract(epoch from expires_at - now()) * 1000))::integer as delay_ms
    from holds
    where id = ${holdId}`.execute(db);
  return rows[0]?.delay_ms;
}

/**
 * Holds that ended at least `graceSeconds` ago by the database clock (expired by the clock, by
 * status, or cancelled) and still have seats in hold_seats: work a worker has not finished.
 * Driven from hold_seats, which never holds more rows than the venue has seats.
 */
export async function selectUnsettled(
  db: Db,
  graceSeconds: number,
  limit: number,
): Promise<string[]> {
  const { rows } = await sql<{ hold_id: string }>`
    select hs.hold_id
    from hold_seats hs
    join holds h on h.id = hs.hold_id
    where h.status <> 'CONFIRMED'
      and coalesce(h.ended_at, h.expires_at) <= now() - make_interval(secs => ${graceSeconds})
    group by hs.hold_id, h.ended_at, h.expires_at
    order by coalesce(h.ended_at, h.expires_at)
    limit ${limit}`.execute(db);
  return rows.map((r) => r.hold_id);
}
