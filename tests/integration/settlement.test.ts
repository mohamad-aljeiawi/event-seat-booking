import type { Db } from '@app/database';
import {
  enqueueExpiry,
  holdsAwaitingSettlement,
  settleJobId,
  SWEEP_GRACE_SECONDS,
  type SettlementQueue,
} from '@app/settlement';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { seedHold } from '../support/holds.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

// The hand-off from "a hold ended" to the workers: the expiry job and the recovery query. The
// workers are paused: the sweep would settle the holds the recovery query is asked about.
describe('settlement hand-off', () => {
  let db: Db;
  let workers: Workers;
  let queue: SettlementQueue;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    workers = connectWorkers();
    await workers.pause();
    queue = workers.queue;
    eventId = await seededEventId();
  });
  beforeEach(() => resetBookingState(db));
  afterAll(async () => {
    await resetBookingState(db);
    await workers.resume();
    await workers.close();
    await db.destroy();
  });

  it('delays the expiry job until the expiry by the database clock, once per hold', async () => {
    const holdId = await seedHold(db, { eventId, userId: 'alice', seatIds: ['A-1-1'] });
    await enqueueExpiry(queue, db, holdId);
    await enqueueExpiry(queue, db, holdId);
    try {
      const job = await queue.getJob(settleJobId('expire', holdId));
      expect(job?.data).toEqual({ holdId });
      expect(await job?.getState()).toBe('delayed');
      expect(job?.opts.delay).toBeGreaterThan(590_000);
      expect(job?.opts.delay).toBeLessThanOrEqual(600_000);
      const delayed = await queue.getDelayed();
      expect(delayed.filter((j) => j.data.holdId === holdId)).toHaveLength(1);
    } finally {
      await queue.remove(settleJobId('expire', holdId));
    }
  });

  it('finds the holds that ended a while ago and still have seats, and nothing else', async () => {
    const grace = SWEEP_GRACE_SECONDS + 1;
    const expiredByClock = await seedHold(db, {
      eventId,
      userId: 'a',
      seatIds: ['A-1-1'],
      expiresInSeconds: -grace,
    });
    const expired = await seedHold(db, {
      eventId,
      userId: 'b',
      seatIds: ['A-2-1'],
      status: 'EXPIRED',
      expiresInSeconds: -grace,
    });
    // Not yet: ended inside the grace period, its own job is still expected.
    await seedHold(db, { eventId, userId: 'c', seatIds: ['A-3-1'], expiresInSeconds: -1 });
    // Not at all: live, confirmed, or already released.
    await seedHold(db, { eventId, userId: 'd', seatIds: ['A-4-1'] });
    await seedHold(db, {
      eventId,
      userId: 'e',
      seatIds: ['A-5-1'],
      status: 'CONFIRMED',
      expiresInSeconds: -grace,
    });
    const released = await seedHold(db, {
      eventId,
      userId: 'f',
      seatIds: ['A-6-1'],
      status: 'EXPIRED',
      expiresInSeconds: -grace,
    });
    await db.deleteFrom('hold_seats').where('hold_id', '=', released).execute();

    expect((await holdsAwaitingSettlement(db)).sort()).toEqual([expiredByClock, expired].sort());
  });
});
