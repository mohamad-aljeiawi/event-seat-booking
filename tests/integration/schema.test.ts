import type { Db } from '@app/database';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';

// The guarantees the database enforces on its own, whatever the application does (R1, R2, R5, R7).
describe('schema: integrity guarantees', () => {
  let db: Db;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    eventId = await seededEventId();
  });
  beforeEach(() => resetBookingState(db));
  afterAll(async () => {
    await resetBookingState(db);
    await db.destroy();
  });

  async function hold(userId: string, seatIds: string[]): Promise<string> {
    const { id } = await db
      .insertInto('holds')
      .values({
        event_id: eventId,
        user_id: userId,
        expires_at: sql<Date>`now() + interval '10 minutes'`,
        seat_ids: seatIds,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return id;
  }

  async function claim(holdId: string, seatIds: string[]): Promise<void> {
    await sql`
      insert into hold_seats (seat_id, hold_id)
      select id, ${holdId}::uuid from seats where event_id = ${eventId}::uuid and label = any(${seatIds})
    `.execute(db);
  }

  async function confirm(holdId: string): Promise<void> {
    await sql`update holds set status = 'CONFIRMED', ended_at = now() where id = ${holdId}::uuid`.execute(
      db,
    );
    await db.insertInto('bookings').values({ hold_id: holdId }).execute();
  }

  it('R1: a seat cannot be in two holds', async () => {
    await claim(await hold('alice', ['B-4-7']), ['B-4-7']);
    const bob = await hold('bob', ['B-4-7']);
    await expect(claim(bob, ['B-4-7'])).rejects.toThrow(/hold_seats_pkey/);
  });

  it('R1: a booked seat cannot be held, released or moved', async () => {
    const alice = await hold('alice', ['B-4-7']);
    await claim(alice, ['B-4-7']);
    await confirm(alice);
    await expect(claim(await hold('bob', ['B-4-7']), ['B-4-7'])).rejects.toThrow(/hold_seats_pkey/);
    await expect(sql`delete from hold_seats`.execute(db)).rejects.toThrow(/is booked/);
  });

  it('R2: one active hold per user per event', async () => {
    await hold('alice', ['A-1-1']);
    await expect(hold('alice', ['A-1-2'])).rejects.toThrow(/holds_one_active_per_user/);
  });

  it('R5: a hold leaves ACTIVE once, and a booking needs a confirmed hold', async () => {
    const alice = await hold('alice', ['A-1-1']);
    await expect(db.insertInto('bookings').values({ hold_id: alice }).execute()).rejects.toThrow(
      /bookings_hold_is_confirmed/,
    );
    await confirm(alice);
    await expect(
      sql`update holds set status = 'EXPIRED' where id = ${alice}::uuid`.execute(db),
    ).rejects.toThrow(/already CONFIRMED/);
  });

  it('R7: a waitlist entry gets at most one offer', async () => {
    const { id: entry } = await db
      .insertInto('waitlist_entries')
      .values({ event_id: eventId, user_id: 'carol', section: 'A', seat_count: 1 })
      .returning('id')
      .executeTakeFirstOrThrow();
    const offer = () =>
      db
        .insertInto('holds')
        .values({
          event_id: eventId,
          user_id: 'carol',
          expires_at: sql<Date>`now() + interval '10 minutes'`,
          seat_ids: ['A-1-1'],
          waitlist_entry_id: entry,
        })
        .execute();
    await offer();
    await sql`update holds set status = 'EXPIRED', ended_at = now()`.execute(db);
    await expect(offer()).rejects.toThrow(/holds_waitlist_entry_id_key/);
  });

  it('enum values outside the type are refused', async () => {
    await expect(
      sql`insert into holds (event_id, user_id, expires_at, seat_ids, status)
          values (${eventId}::uuid, 'x', now() + interval '1 minute', '{A-1-1}', 'active')`.execute(
        db,
      ),
    ).rejects.toThrow(/invalid input value for enum hold_status/);
  });

  it('holds.seat_ids keeps the seats an ended hold had, and never changes', async () => {
    const alice = await hold('alice', ['B-4-7', 'B-4-8']);
    await claim(alice, ['B-4-7', 'B-4-8']);
    // Releasing writes only what it wrote before: the status, and the hold_seats rows go.
    await sql`update holds set status = 'CANCELLED', ended_at = now() where id = ${alice}::uuid`.execute(
      db,
    );
    await sql`delete from hold_seats where hold_id = ${alice}::uuid`.execute(db);
    const row = await db
      .selectFrom('holds')
      .select('seat_ids')
      .where('id', '=', alice)
      .executeTakeFirstOrThrow();
    expect(row.seat_ids).toEqual(['B-4-7', 'B-4-8']);
    await expect(
      sql`update holds set seat_ids = '{A-1-1}' where id = ${alice}::uuid`.execute(db),
    ).rejects.toThrow(/keeps the seats it was created with/);
  });
});
