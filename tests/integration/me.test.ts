import { errorBodySchema, meResponseSchema, type MeResponse } from '@app/contracts';
import type { Db } from '@app/database';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';

// GET /me in each state a user can be in (ASSUMPTIONS 2.9, 3.6).
describe('GET /me', () => {
  let db: Db;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    eventId = await seededEventId();
  });
  afterAll(() => db.destroy());
  beforeEach(() => resetBookingState(db));

  async function me(userId: string): Promise<MeResponse> {
    const response = await api('GET', '/me', { userId });
    expect(response.status).toBe(200);
    return meResponseSchema.strict().parse(response.body);
  }

  const expiresAt = async (holdId: string) =>
    (
      await db
        .selectFrom('holds')
        .where('id', '=', holdId)
        .select('expires_at')
        .executeTakeFirstOrThrow()
    ).expires_at.toISOString();

  /** An offer as the worker leaves it: the entry OFFERED, and a live hold that names it. */
  async function seedOffer(userId: string, section: string, seatIds: string[]) {
    const entryId = await seedWaitingEntry(db, { eventId, userId, section, count: seatIds.length });
    await db
      .updateTable('waitlist_entries')
      .set({ status: 'OFFERED' })
      .where('id', '=', entryId)
      .execute();
    const holdId = await seedHold(db, { eventId, userId, seatIds });
    await db
      .updateTable('holds')
      .set({ waitlist_entry_id: entryId })
      .where('id', '=', holdId)
      .execute();
    return { entryId, holdId };
  }

  it('answers 400 INVALID_REQUEST without X-User-Id', async () => {
    const response = await api('GET', '/me', { userId: null });
    expect(response.status).toBe(400);
    expect(errorBodySchema.parse(response.body).error.code).toBe('INVALID_REQUEST');
  });

  it('nothing: no hold, no bookings, no entries', async () => {
    expect(await me('alice')).toEqual({ activeHold: null, bookings: [], waitlist: [] });
  });

  it('an active hold: its seats in order, the database expiry, not from the waitlist', async () => {
    const holdId = await seedHold(db, { eventId, userId: 'alice', seatIds: ['B-4-8', 'B-4-7'] });
    await seedHold(db, { eventId, userId: 'bob', seatIds: ['B-4-9'] });
    expect(await me('alice')).toEqual({
      activeHold: {
        holdId,
        seatIds: ['B-4-7', 'B-4-8'],
        expiresAt: await expiresAt(holdId),
        fromWaitlist: false,
      },
      bookings: [],
      waitlist: [],
    });
  });

  it('a hold the clock has passed, or that ended, is not active', async () => {
    await seedHold(db, { eventId, userId: 'alice', seatIds: ['B-4-7'], expiresInSeconds: -1 });
    await seedHold(db, { eventId, userId: 'alice', seatIds: ['B-4-8'], status: 'EXPIRED' });
    await seedHold(db, { eventId, userId: 'alice', seatIds: ['B-4-9'], status: 'CANCELLED' });
    expect(await me('alice')).toEqual({ activeHold: null, bookings: [], waitlist: [] });
  });

  it('an offer: the hold from the waitlist, and its entry offered with no position', async () => {
    await seedWaitingEntry(db, { eventId, userId: 'bob', section: 'C' });
    const { entryId, holdId } = await seedOffer('alice', 'C', ['C-2-3', 'C-2-4']);
    expect(await me('alice')).toEqual({
      activeHold: {
        holdId,
        seatIds: ['C-2-3', 'C-2-4'],
        expiresAt: await expiresAt(holdId),
        fromWaitlist: true,
      },
      bookings: [],
      waitlist: [{ entryId, section: 'C', count: 2, status: 'offered', position: null }],
    });
  });

  it('bookings: each with its seats and the time it was booked, oldest first', async () => {
    const first = await seedHold(db, {
      eventId,
      userId: 'alice',
      seatIds: ['A-1-2', 'A-1-1'],
      status: 'CONFIRMED',
    });
    const second = await seedHold(db, {
      eventId,
      userId: 'alice',
      seatIds: ['D-9-9'],
      status: 'CONFIRMED',
    });
    await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-1-3'], status: 'CONFIRMED' });
    const bookings = await db
      .selectFrom('bookings')
      .where('hold_id', 'in', [first, second])
      .select(['id', 'hold_id', 'created_at'])
      .execute();
    const booking = (holdId: string) => {
      const row = bookings.find((b) => b.hold_id === holdId);
      if (row === undefined) throw new Error('no booking');
      return { bookingId: row.id, bookedAt: row.created_at.toISOString() };
    };

    expect(await me('alice')).toEqual({
      activeHold: null,
      bookings: [
        { ...booking(first), seatIds: ['A-1-1', 'A-1-2'] },
        { ...booking(second), seatIds: ['D-9-9'] },
      ],
      waitlist: [],
    });
  });

  it('waiting and ended entries: a live position while waiting, null after', async () => {
    await seedWaitingEntry(db, { eventId, userId: 'bob', section: 'E' });
    const cancelled = await seedWaitingEntry(db, { eventId, userId: 'alice', section: 'D' });
    await db
      .updateTable('waitlist_entries')
      .set({ status: 'CANCELLED' })
      .where('id', '=', cancelled)
      .execute();
    const { entryId: offered, holdId } = await seedOffer('alice', 'D', ['D-1-1']);
    await db
      .updateTable('holds')
      .set({ status: 'EXPIRED', ended_at: sql`now()` })
      .where('id', '=', holdId)
      .execute();
    const waiting = await seedWaitingEntry(db, {
      eventId,
      userId: 'alice',
      section: 'E',
      count: 3,
    });

    expect(await me('alice')).toEqual({
      activeHold: null,
      bookings: [],
      waitlist: [
        { entryId: cancelled, section: 'D', count: 1, status: 'cancelled', position: null },
        { entryId: offered, section: 'D', count: 1, status: 'offered', position: null },
        { entryId: waiting, section: 'E', count: 3, status: 'waiting', position: 2 },
      ],
    });
  });

  it('a user with everything at once: a hold, bookings and entries', async () => {
    await seedHold(db, {
      eventId,
      userId: 'محمد',
      seatIds: ['A-5-5'],
      status: 'CONFIRMED',
    });
    const { entryId, holdId } = await seedOffer('محمد', 'B', ['B-1-1']);
    const result = await me('محمد');
    expect(result.activeHold).toMatchObject({ holdId, fromWaitlist: true, seatIds: ['B-1-1'] });
    expect(result.bookings.map((b) => b.seatIds)).toEqual([['A-5-5']]);
    expect(result.waitlist.map((e) => [e.entryId, e.status, e.position])).toEqual([
      [entryId, 'offered', null],
    ]);
  });
});
