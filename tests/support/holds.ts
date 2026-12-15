import type { Db, HoldStatus } from '@app/database';
import { sql } from 'kysely';

export interface SeededHold {
  eventId: string;
  userId: string;
  seatIds: string[];
  status?: HoldStatus;
  /** When it expires, from now by the database clock: negative for a hold the clock has passed. */
  expiresInSeconds?: number;
}

/**
 * Writes a hold and its seats straight into the database, as the API or a worker would leave
 * it, for tests that need a state no endpoint creates yet. A confirmed hold gets its booking.
 */
export async function seedHold(db: Db, hold: SeededHold): Promise<string> {
  const status = hold.status ?? 'ACTIVE';
  const expiresIn = hold.expiresInSeconds ?? 600;
  return db.transaction().execute(async (tx) => {
    const { rows } = await sql<{ id: string }>`
      insert into holds (event_id, user_id, status, created_at, expires_at, ended_at, seat_ids)
      select ${hold.eventId}::uuid, ${hold.userId}, ${status}::hold_status, x.created, x.expires,
        case when ${status} = 'ACTIVE' then null else least(x.expires, now()) end, ${hold.seatIds}
      from (
        select now() + make_interval(secs => ${expiresIn}) - interval '10 minutes' as created,
               now() + make_interval(secs => ${expiresIn}) as expires
      ) x
      returning id`.execute(tx);
    const id = rows[0]?.id;
    if (id === undefined) throw new Error('hold not created');
    await sql`
      insert into hold_seats (seat_id, hold_id)
      select id, ${id}::uuid from seats
      where event_id = ${hold.eventId}::uuid and label = any(${hold.seatIds})`.execute(tx);
    if (status === 'CONFIRMED') await tx.insertInto('bookings').values({ hold_id: id }).execute();
    return id;
  });
}

export async function seedWaitingEntry(
  db: Db,
  entry: { eventId: string; userId: string; section: string; count?: number },
): Promise<string> {
  const { id } = await db
    .insertInto('waitlist_entries')
    .values({
      event_id: entry.eventId,
      user_id: entry.userId,
      section: entry.section,
      seat_count: entry.count ?? 1,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** Who has each of these seats in hold_seats now: seat id → hold id. */
export async function claimsOf(
  db: Db,
  eventId: string,
  seatIds: string[],
): Promise<Record<string, string>> {
  const rows = await db
    .selectFrom('hold_seats as hs')
    .innerJoin('seats as s', 's.id', 'hs.seat_id')
    .where('s.event_id', '=', eventId)
    .where('s.label', 'in', seatIds)
    .select(['s.label', 'hs.hold_id'])
    .execute();
  return Object.fromEntries(rows.map((r) => [r.label, r.hold_id]));
}
