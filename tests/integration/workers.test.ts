import type { Db } from '@app/database';
import { settleHold } from '@app/release';
import {
  enqueueExpiry,
  enqueueSettle,
  PAUSE_CHECK_MS,
  PAUSE_LEASE_KEY,
  PAUSE_LEASE_MS,
  pauseSettlement,
  settleJobId,
  SWEEP_GRACE_SECONDS,
} from '@app/settlement';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';
import { bookSectionExcept, entryOutcomes } from '../support/offers.ts';
import { connectWorkers, waitFor, type Workers } from '../support/workers.ts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The two worker processes `docker compose up` started, end to end: jobs reach them through the
// queue, and the sweep finds what no job covers. Nothing here runs worker logic itself, except
// the crash, which leaves the rest to them.
describe('the running workers', () => {
  let db: Db;
  let workers: Workers;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    workers = connectWorkers();
    await workers.resume();
    eventId = await seededEventId();
  });
  beforeEach(() => resetBookingState(db));
  afterAll(async () => {
    await resetBookingState(db);
    await workers.close();
    await db.destroy();
  });

  async function hold(holdId: string) {
    const { rows } = await sql<{ status: string; claims: number; settled_after_ms: number }>`
      select status::text,
        (select count(*)::integer from hold_seats where hold_id = h.id) as claims,
        (extract(epoch from now() - expires_at) * 1000)::integer as settled_after_ms
      from holds h where id = ${holdId}::uuid`.execute(db);
    return rows[0];
  }

  /** Waits until the hold is marked ended and has no seats left. */
  function settled(holdId: string, timeoutMs: number) {
    return waitFor(
      async () => {
        const h = await hold(holdId);
        return h !== undefined && h.status !== 'ACTIVE' && h.claims === 0 ? h : undefined;
      },
      timeoutMs,
      `hold ${holdId} to be settled`,
    );
  }

  it('ends a hold promptly at its expiry and hands its seats to the queue', async () => {
    await bookSectionExcept(db, eventId, 'C', ['C-2-4', 'C-2-5']);
    const holdId = await seedHold(db, {
      eventId,
      userId: 'holder',
      seatIds: ['C-2-4', 'C-2-5'],
      expiresInSeconds: 1,
    });
    await seedWaitingEntry(db, { eventId, userId: 'ann', section: 'C', count: 2 });
    await enqueueExpiry(workers.queue, db, holdId);

    const ended = await settled(holdId, 10_000);
    expect(ended.status).toBe('EXPIRED');
    // Its own delayed job ran, well before the sweep's grace would have.
    expect(ended.settled_after_ms).toBeLessThan(SWEEP_GRACE_SECONDS * 1000);

    const [ann] = await entryOutcomes(db, eventId);
    expect(ann).toMatchObject({ status: 'OFFERED', offered: ['C-2-4', 'C-2-5'] });
    // The offer is a hold like any other: it has its own expiry job.
    const { rows } = await sql<{ id: string }>`
      select id from holds where waitlist_entry_id is not null`.execute(db);
    const offer = await workers.queue.getJob(settleJobId('expire', rows[0]?.id ?? ''));
    expect(await offer?.getState()).toBe('delayed');
    await offer?.remove();
  });

  it("settles a cancel's job at once", async () => {
    const holdId = await seedHold(db, {
      eventId,
      userId: 'alice',
      seatIds: ['E-3-1'],
      status: 'CANCELLED',
    });
    await enqueueSettle(workers.queue, 'cancel', holdId);
    expect(await settled(holdId, 5_000)).toMatchObject({ status: 'CANCELLED', claims: 0 });
  });

  it('recovers a hold whose job was lost: the sweep settles it', async () => {
    // Expired by the clock, never marked, and no job: as if the API crashed before enqueueing.
    const holdId = await seedHold(db, {
      eventId,
      userId: 'alice',
      seatIds: ['E-4-1', 'E-4-2'],
      expiresInSeconds: -1,
    });
    const ended = await settled(holdId, 20_000);
    expect(ended.status).toBe('EXPIRED');
  });

  it('finishes the work of a worker that crashed mid-way', async () => {
    await bookSectionExcept(db, eventId, 'D', ['D-6-1', 'D-6-2']);
    const holdId = await seedHold(db, {
      eventId,
      userId: 'holder',
      seatIds: ['D-6-1', 'D-6-2'],
      expiresInSeconds: -1,
    });
    await seedWaitingEntry(db, { eventId, userId: 'ann', section: 'D', count: 2 });
    await expect(
      settleHold(db, holdId, {
        afterWrite: (write) => {
          if (write === 'open-offer') throw new Error('crashed');
        },
      }),
    ).rejects.toThrow('crashed');

    await settled(holdId, 20_000);
    expect(await entryOutcomes(db, eventId)).toMatchObject([
      { user: 'ann', status: 'OFFERED', offered: ['D-6-1', 'D-6-2'] },
    ]);
  });

  describe('a pause of the workers', () => {
    async function cancelledHold(seatId: string): Promise<string> {
      return seedHold(db, { eventId, userId: 'alice', seatIds: [seatId], status: 'CANCELLED' });
    }

    it('ends by itself when nobody renews its lease, as after a killed test run', async () => {
      const holdId = await cancelledHold('E-6-1');
      // What a run killed while paused leaves behind: a lease that nobody renews.
      await pauseSettlement(workers.queue, workers.redis);
      const paused = performance.now();
      await enqueueSettle(workers.queue, 'cancel', holdId);
      await pause(1_000);
      expect(await hold(holdId)).toMatchObject({ claims: 1 });

      await waitFor(
        async () => ((await workers.queue.isPaused()) ? undefined : true),
        PAUSE_LEASE_MS + PAUSE_CHECK_MS + 3_000,
        'the workers to resume by themselves',
      );
      expect(performance.now() - paused).toBeGreaterThanOrEqual(PAUSE_LEASE_MS - 100);
      expect(await workers.redis.exists(PAUSE_LEASE_KEY)).toBe(0);
      // The job added during the pause runs once they resume.
      expect(await settled(holdId, 5_000)).toMatchObject({ status: 'CANCELLED', claims: 0 });
    });

    it('lasts past its lease while the test that paused renews it', async () => {
      const holdId = await cancelledHold('E-6-2');
      await workers.pause();
      try {
        await enqueueSettle(workers.queue, 'cancel', holdId);
        await pause(PAUSE_LEASE_MS + 2 * PAUSE_CHECK_MS);
        expect(await workers.queue.isPaused()).toBe(true);
        expect(await hold(holdId)).toMatchObject({ claims: 1 });
      } finally {
        await workers.resume();
      }
      expect(await settled(holdId, 5_000)).toMatchObject({ claims: 0 });
    });
  });
});
