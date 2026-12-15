import type { Db, WaitlistStatus } from '@app/database';
import { sql } from 'kysely';

export interface EntryRow {
  id: string;
  user_id: string;
  section: string;
  seat_count: number;
  status: WaitlistStatus;
  /** Place among the section's WAITING entries by join order, from 1; null once it stops waiting. */
  position: number | null;
}

const ENTRY_COLUMNS = sql<EntryRow>`
  w.id, w.user_id, w.section, w.seat_count, w.status,
  case when w.status = 'WAITING' then (
    select count(*)::integer from waitlist_entries ahead
    where ahead.event_id = w.event_id and ahead.section = w.section
      and ahead.status = 'WAITING' and ahead.queue_no <= w.queue_no
  ) end as position`;

export async function selectEntry(db: Db, entryId: string): Promise<EntryRow | undefined> {
  const { rows } = await sql<EntryRow>`
    select ${ENTRY_COLUMNS} from waitlist_entries w where w.id = ${entryId}::uuid`.execute(db);
  return rows[0];
}

/** Every entry of the user, in the order they joined. */
export async function selectUserEntries(db: Db, userId: string): Promise<EntryRow[]> {
  const { rows } = await sql<EntryRow>`
    select ${ENTRY_COLUMNS} from waitlist_entries w
    where w.user_id = ${userId}
    order by w.queue_no`.execute(db);
  return rows;
}

export async function hasWaitingEntry(db: Db, eventId: string, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('waitlist_entries')
    .where('event_id', '=', eventId)
    .where('user_id', '=', userId)
    .where('status', '=', 'WAITING')
    .select('id')
    .executeTakeFirst();
  return row !== undefined;
}

/** A hold that is ACTIVE and that the clock has not passed: one past its expiry has ended (R4). */
export async function hasLiveHold(db: Db, eventId: string, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('holds')
    .where('event_id', '=', eventId)
    .where('user_id', '=', userId)
    .where('status', '=', 'ACTIVE')
    .where(sql<boolean>`expires_at > now()`)
    .select('id')
    .executeTakeFirst();
  return row !== undefined;
}

export async function insertEntry(
  db: Db,
  entry: { eventId: string; userId: string; section: string; count: number },
): Promise<string> {
  const { id } = await db
    .insertInto('waitlist_entries')
    .values({
      event_id: entry.eventId,
      user_id: entry.userId,
      section: entry.section,
      seat_count: entry.count,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/**
 * WAITING → CANCELLED for the user's own entry, returning its event and section; undefined when it
 * is not theirs or not waiting.
 */
export function cancelWaiting(
  db: Db,
  entryId: string,
  userId: string,
): Promise<{ event_id: string; section: string } | undefined> {
  return db
    .updateTable('waitlist_entries')
    .set({ status: 'CANCELLED' })
    .where('id', '=', entryId)
    .where('user_id', '=', userId)
    .where('status', '=', 'WAITING')
    .returning(['event_id', 'section'])
    .executeTakeFirst();
}
