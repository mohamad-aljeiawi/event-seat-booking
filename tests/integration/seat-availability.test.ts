import type { Db } from '@app/database';
import { seatListSchema, type SeatStatus } from '@app/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

// One definition of availability (seat_states), as GET /events/:eventId/seats shows it to the
// holder and to everyone else, by the database clock (ASSUMPTIONS 2.5).
// The workers are paused: their sweep would settle the ended holds these tests read.
describe('seat availability', () => {
  let db: Db;
  let workers: Workers;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    workers = connectWorkers();
    await workers.pause();
    eventId = await seededEventId();
  });
  beforeEach(() => resetBookingState(db));
  afterAll(async () => {
    await resetBookingState(db);
    await workers.resume();
    await workers.close();
    await db.destroy();
  });

  async function statuses(userId: string, seatIds: string[]): Promise<Record<string, SeatStatus>> {
    const response = await api('GET', `/events/${eventId}/seats`, { userId });
    expect(response.status).toBe(200);
    const seats = seatListSchema.parse(response.body);
    return Object.fromEntries(
      seats.filter((s) => seatIds.includes(s.seatId)).map((s) => [s.seatId, s.status]),
    );
  }

  it('shows each kind of hold right, to the holder and to another user', async () => {
    // Section A has no queue; section C has a waiting entry.
    await seedWaitingEntry(db, { eventId, userId: 'carol', section: 'C' });
    const cases = [
      // seat, holder, how the hold was left, [as the holder, as anyone else]
      { seat: 'A-1-1', holder: 'u1', hold: {}, expected: ['mine', 'held'] },
      // Past expiry, no worker yet. No queue: free at once. A queue: held back, and not mine.
      { seat: 'A-2-1', holder: 'u2', hold: { expiresInSeconds: -5 }, expected: ['free', 'free'] },
      { seat: 'C-2-1', holder: 'u3', hold: { expiresInSeconds: -5 }, expected: ['held', 'held'] },
      { seat: 'A-3-1', holder: 'u4', hold: { status: 'CANCELLED' }, expected: ['free', 'free'] },
      { seat: 'C-3-1', holder: 'u5', hold: { status: 'CANCELLED' }, expected: ['held', 'held'] },
      // Marked EXPIRED by a worker that has not handed the seats out yet.
      {
        seat: 'C-4-1',
        holder: 'u6',
        hold: { status: 'EXPIRED', expiresInSeconds: -60 },
        expected: ['held', 'held'],
      },
      {
        seat: 'A-5-1',
        holder: 'u7',
        hold: { status: 'CONFIRMED' },
        expected: ['booked', 'booked'],
      },
    ] as const;
    for (const c of cases) {
      await seedHold(db, { eventId, userId: c.holder, seatIds: [c.seat], ...c.hold });
    }

    const seats = cases.map((c) => c.seat);
    const asOther = await statuses('bob', [...seats, 'A-9-9']);
    expect(asOther['A-9-9']).toBe('free');
    for (const c of cases) {
      const asHolder = await statuses(c.holder, [c.seat]);
      expect.soft(asHolder[c.seat], `${c.seat} as its holder`).toBe(c.expected[0]);
      expect.soft(asOther[c.seat], `${c.seat} as another user`).toBe(c.expected[1]);
    }
  });

  it('turns a live hold into a free seat the moment the clock passes its expiry', async () => {
    await seedHold(db, { eventId, userId: 'alice', seatIds: ['B-1-1'], expiresInSeconds: 2 });
    expect(await statuses('bob', ['B-1-1'])).toEqual({ 'B-1-1': 'held' });
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    expect(await statuses('bob', ['B-1-1'])).toEqual({ 'B-1-1': 'free' });
  });

  it('releases seats held back for a queue once the queue is empty', async () => {
    const entry = await seedWaitingEntry(db, { eventId, userId: 'carol', section: 'D' });
    await seedHold(db, { eventId, userId: 'alice', seatIds: ['D-1-1'], expiresInSeconds: -5 });
    expect(await statuses('bob', ['D-1-1'])).toEqual({ 'D-1-1': 'held' });
    await db
      .updateTable('waitlist_entries')
      .set({ status: 'CANCELLED' })
      .where('id', '=', entry)
      .execute();
    expect(await statuses('bob', ['D-1-1'])).toEqual({ 'D-1-1': 'free' });
  });
});
