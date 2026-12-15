import type { Db, HoldStatus } from '@app/database';
import { sql } from 'kysely';

/** The ids among `labels` that name no seat of the event. */
export async function selectUnknownSeatIds(
  db: Db,
  eventId: string,
  labels: readonly string[],
): Promise<string[]> {
  const known = new Set(
    (
      await db
        .selectFrom('seats')
        .where('event_id', '=', eventId)
        .where('label', 'in', labels)
        .select('label')
        .execute()
    ).map((r) => r.label),
  );
  return labels.filter((label) => !known.has(label));
}

/** Whether the user has a WAITING waitlist entry for the event (ASSUMPTIONS 2.4). */
export async function selectIsWaiting(db: Db, eventId: string, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('waitlist_entries')
    .where('event_id', '=', eventId)
    .where('user_id', '=', userId)
    .where('status', '=', 'WAITING')
    .select('id')
    .executeTakeFirst();
  return row !== undefined;
}

/** Whether the user has an ACTIVE hold for the event that the clock has not passed (R2). */
export async function selectHasLiveHold(db: Db, eventId: string, userId: string): Promise<boolean> {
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

export async function selectHoldStatus(db: Db, holdId: string): Promise<HoldStatus | undefined> {
  const row = await db
    .selectFrom('holds')
    .where('id', '=', holdId)
    .select('status')
    .executeTakeFirst();
  return row?.status;
}

export async function selectHoldEvent(db: Db, holdId: string): Promise<string | undefined> {
  const row = await db
    .selectFrom('holds')
    .where('id', '=', holdId)
    .select('event_id')
    .executeTakeFirst();
  return row?.event_id;
}

export async function insertBooking(db: Db, holdId: string): Promise<string> {
  const { id } = await db
    .insertInto('bookings')
    .values({ hold_id: holdId })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

/** The seats a hold has in hold_seats now, in section, row and seat order. */
export async function selectClaimedSeatIds(db: Db, holdId: string): Promise<string[]> {
  const rows = await db
    .selectFrom('hold_seats as hs')
    .innerJoin('seats as s', 's.id', 'hs.seat_id')
    .where('hs.hold_id', '=', holdId)
    .select('s.label')
    .orderBy('s.section')
    .orderBy('s.row_no')
    .orderBy('s.seat_no')
    .execute();
  return rows.map((r) => r.label);
}

export interface IdempotencyRecord {
  request_hash: string;
  response_status: number;
  response_body: unknown;
}

/** The user's record for the key, if it was written less than `ttlHours` ago by the database clock. */
export async function selectRecord(
  db: Db,
  userId: string,
  key: string,
  ttlHours: number,
): Promise<IdempotencyRecord | undefined> {
  const row = await db
    .selectFrom('idempotency_records')
    .where('user_id', '=', userId)
    .where('key', '=', key)
    .where(sql<boolean>`created_at > now() - make_interval(hours => ${ttlHours})`)
    .select(['request_hash', 'response_status', 'response_body'])
    .executeTakeFirst();
  if (row === undefined || row.response_status === null) return undefined;
  return { ...row, response_status: row.response_status };
}

/** Writes the first response for the key; a record older than the window is replaced. */
export async function upsertRecord(
  db: Db,
  record: { userId: string; key: string; requestHash: string; status: number; body: unknown },
): Promise<void> {
  const values = {
    request_hash: record.requestHash,
    response_status: record.status,
    response_body: JSON.stringify(record.body),
  };
  await db
    .insertInto('idempotency_records')
    .values({ user_id: record.userId, key: record.key, ...values })
    .onConflict((oc) =>
      oc.columns(['user_id', 'key']).doUpdateSet({ ...values, created_at: sql`now()` }),
    )
    .execute();
}

export async function savepoint(db: Db): Promise<void> {
  await sql`savepoint request`.execute(db);
}

export async function rollbackToSavepoint(db: Db): Promise<void> {
  await sql`rollback to savepoint request`.execute(db);
}
