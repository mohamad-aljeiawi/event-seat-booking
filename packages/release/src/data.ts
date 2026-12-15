import type { Db, HoldStatus } from '@app/database';
import { sql } from 'kysely';

export interface HoldState {
  event_id: string;
  user_id: string;
  status: HoldStatus;
  past_expiry: boolean;
}

/** The hold's status and whether the database clock has passed its expiry; unlocked. */
export function selectHoldState(db: Db, holdId: string): Promise<HoldState | undefined> {
  return db
    .selectFrom('holds')
    .where('id', '=', holdId)
    .select(['event_id', 'user_id', 'status', sql<boolean>`expires_at <= now()`.as('past_expiry')])
    .executeTakeFirst();
}

export interface WaitingEntry {
  id: string;
  user_id: string;
  seat_count: number;
}

/** The section's waiting entries in the order people joined. */
export function selectWaiting(db: Db, eventId: string, section: string): Promise<WaitingEntry[]> {
  return db
    .selectFrom('waitlist_entries')
    .where('event_id', '=', eventId)
    .where('section', '=', section)
    .where('status', '=', 'WAITING')
    .select(['id', 'user_id', 'seat_count'])
    .orderBy('queue_no')
    .execute();
}

export interface ActiveHold {
  id: string;
  user_id: string;
  past_expiry: boolean;
}

/** The ACTIVE holds these users have for the event, live or past their expiry, in id order. */
export function selectActiveHolds(
  db: Db,
  eventId: string,
  userIds: readonly string[],
): Promise<ActiveHold[]> {
  if (userIds.length === 0) return Promise.resolve([]);
  return db
    .selectFrom('holds')
    .where('event_id', '=', eventId)
    .where('user_id', 'in', userIds)
    .where('status', '=', 'ACTIVE')
    .select(['id', 'user_id', sql<boolean>`expires_at <= now()`.as('past_expiry')])
    .orderBy('id')
    .execute();
}

/** WAITING → OFFERED, only if the entry still waits. False when it has left the queue. */
export async function markOffered(db: Db, entryId: string): Promise<boolean> {
  const row = await db
    .updateTable('waitlist_entries')
    .set({ status: 'OFFERED' })
    .where('id', '=', entryId)
    .where('status', '=', 'WAITING')
    .returning('id')
    .executeTakeFirst();
  return row !== undefined;
}
