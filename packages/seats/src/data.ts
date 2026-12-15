import { HOLD_TTL_MINUTES } from '@app/booking';
import type { Db, HoldStatus, SeatAvailability } from '@app/database';
import { sql } from 'kysely';

export interface SeatStateRow {
  seat_id: number;
  label: string;
  section: string;
  row_no: number;
  seat_no: number;
  hold_id: string | null;
  holder_id: string | null;
  availability: SeatAvailability;
}

export interface HoldRow {
  id: string;
  user_id: string;
  status: HoldStatus;
  past_expiry: boolean;
}

const STATE_COLUMNS = [
  'seat_id',
  'label',
  'section',
  'row_no',
  'seat_no',
  'hold_id',
  'holder_id',
  'availability',
] as const;

/** Every seat of the event in section, row and seat order, by the database clock. */
export function selectEventStates(db: Db, eventId: string): Promise<SeatStateRow[]> {
  return db
    .selectFrom('seat_states')
    .where('event_id', '=', eventId)
    .select(STATE_COLUMNS)
    .orderBy('section')
    .orderBy('row_no')
    .orderBy('seat_no')
    .execute();
}

export function selectStates(db: Db, seatIds: readonly number[]): Promise<SeatStateRow[]> {
  if (seatIds.length === 0) return Promise.resolve([]);
  return db
    .selectFrom('seat_states')
    .where('seat_id', 'in', seatIds)
    .select(STATE_COLUMNS)
    .orderBy('section')
    .orderBy('row_no')
    .orderBy('seat_no')
    .execute();
}

export function selectStatesByLabel(
  db: Db,
  eventId: string,
  labels: readonly string[],
): Promise<SeatStateRow[]> {
  if (labels.length === 0) return Promise.resolve([]);
  return db
    .selectFrom('seat_states')
    .where('event_id', '=', eventId)
    .where('label', 'in', labels)
    .select(STATE_COLUMNS)
    .orderBy('section')
    .orderBy('row_no')
    .orderBy('seat_no')
    .execute();
}

export function selectSectionStates(
  db: Db,
  eventId: string,
  section: string,
): Promise<SeatStateRow[]> {
  return db
    .selectFrom('seat_states')
    .where('event_id', '=', eventId)
    .where('section', '=', section)
    .select(STATE_COLUMNS)
    .orderBy('row_no')
    .orderBy('seat_no')
    .execute();
}

/** The advisory-lock key space of per-user locks; another kind of lock takes another number. */
const USER_LOCK_SPACE = 1;

/** A transaction-level advisory lock on the user, released at commit or rollback. */
export async function lockUserKey(db: Db, userId: string): Promise<void> {
  await sql`select pg_advisory_xact_lock(${USER_LOCK_SPACE}::integer, hashtext(${userId}))`.execute(
    db,
  );
}

/**
 * Locks the seat rows, in id order and in one statement, so every transaction that takes seats
 * queues behind the one before it without a deadlock. Returns the ids locked.
 */
export async function lockRowsOf(db: Db, eventId: string, labels: readonly string[]) {
  const { rows } = await sql<{ id: number }>`
    select id from seats
    where event_id = ${eventId}
      and (section, row_no) in (
        select section, row_no from seats where event_id = ${eventId} and label = any(${labels})
      )
    order by id
    for update`.execute(db);
  return rows.map((r) => r.id);
}

export async function lockSections(db: Db, eventId: string, sections: readonly string[]) {
  const { rows } = await sql<{ id: number }>`
    select id from seats
    where event_id = ${eventId} and section = any(${sections})
    order by id
    for update`.execute(db);
  return rows.map((r) => r.id);
}

/** The event and sections of the seats a hold still has in hold_seats. */
export async function selectClaimedSections(db: Db, holdId: string) {
  return db
    .selectFrom('hold_seats as hs')
    .innerJoin('seats as s', 's.id', 'hs.seat_id')
    .where('hs.hold_id', '=', holdId)
    .select(['s.event_id', 's.section'])
    .distinct()
    .execute();
}

/** Locks holds in id order: the second lock level, after seats. */
export async function lockHolds(db: Db, holdIds: readonly string[]): Promise<HoldRow[]> {
  if (holdIds.length === 0) return [];
  const { rows } = await sql<HoldRow>`
    select id, user_id, status, expires_at <= now() as past_expiry
    from holds
    where id = any(${holdIds}::uuid[])
    order by id
    for update`.execute(db);
  return rows;
}

export async function selectStaleActiveHold(db: Db, eventId: string, userId: string) {
  const row = await db
    .selectFrom('holds')
    .where('event_id', '=', eventId)
    .where('user_id', '=', userId)
    .where('status', '=', 'ACTIVE')
    .where(sql<boolean>`expires_at <= now()`)
    .select('id')
    .executeTakeFirst();
  return row?.id;
}

/** ACTIVE → EXPIRED for the given holds the clock has passed. It ended at its expiry time. */
export async function expireDue(db: Db, holdIds: readonly string[]): Promise<string[]> {
  if (holdIds.length === 0) return [];
  const rows = await db
    .updateTable('holds')
    .set({ status: 'EXPIRED', ended_at: sql`expires_at` })
    .where('id', 'in', holdIds)
    .where('status', '=', 'ACTIVE')
    .where(sql<boolean>`expires_at <= now()`)
    .returning('id')
    .execute();
  return rows.map((r) => r.id);
}

/** ACTIVE → CONFIRMED or CANCELLED, only while the clock has not passed the expiry. */
export async function endLive(
  db: Db,
  holdId: string,
  status: 'CONFIRMED' | 'CANCELLED',
  userId: string | undefined,
): Promise<boolean> {
  let query = db
    .updateTable('holds')
    .set({ status, ended_at: sql`now()` })
    .where('id', '=', holdId)
    .where('status', '=', 'ACTIVE')
    .where(sql<boolean>`expires_at > now()`);
  if (userId !== undefined) query = query.where('user_id', '=', userId);
  const row = await query.returning('id').executeTakeFirst();
  return row !== undefined;
}

export function selectHold(db: Db, holdId: string): Promise<HoldRow | undefined> {
  return db
    .selectFrom('holds')
    .where('id', '=', holdId)
    .select(['id', 'user_id', 'status', sql<boolean>`expires_at <= now()`.as('past_expiry')])
    .executeTakeFirst();
}

/** Deletes the claims of the given ended holds on the given seats only. */
export async function deleteClaims(
  db: Db,
  seatIds: readonly number[],
  holdIds: readonly string[],
): Promise<void> {
  if (seatIds.length === 0 || holdIds.length === 0) return;
  await db
    .deleteFrom('hold_seats')
    .where('seat_id', 'in', seatIds)
    .where('hold_id', 'in', holdIds)
    .execute();
}

/** Deletes every claim of a hold that has ended (EXPIRED or CANCELLED), returning the seats. */
export async function deleteEndedClaims(db: Db, holdId: string): Promise<string[]> {
  const { rows } = await sql<{ label: string }>`
    with released as (
      delete from hold_seats hs
      using holds h
      where hs.hold_id = ${holdId} and h.id = hs.hold_id and h.status in ('EXPIRED', 'CANCELLED')
      returning hs.seat_id
    )
    select s.label from released r join seats s on s.id = r.seat_id
    order by s.section, s.row_no, s.seat_no`.execute(db);
  return rows.map((r) => r.label);
}

export interface NewHold {
  eventId: string;
  userId: string;
  seatLabels: string[];
  waitlistEntryId: string | null;
}

/** R4: the hold expires exactly HOLD_TTL_MINUTES after it is created, both by the database clock. */
export function insertHold(db: Db, hold: NewHold) {
  return db
    .insertInto('holds')
    .values({
      event_id: hold.eventId,
      user_id: hold.userId,
      expires_at: sql`now() + make_interval(mins => ${HOLD_TTL_MINUTES})`,
      seat_ids: hold.seatLabels,
      waitlist_entry_id: hold.waitlistEntryId,
    })
    .returning(['id', 'expires_at'])
    .executeTakeFirstOrThrow();
}

/** Claims the seats; a seat another hold has is skipped, and missing from the ids returned. */
export async function insertClaims(
  db: Db,
  holdId: string,
  seatIds: readonly number[],
): Promise<number[]> {
  const rows = await db
    .insertInto('hold_seats')
    .values(seatIds.map((seat_id) => ({ seat_id, hold_id: holdId })))
    .onConflict((oc) => oc.column('seat_id').doNothing())
    .returning('seat_id')
    .execute();
  return rows.map((r) => r.seat_id);
}
