import {
  confirmHoldResponseSchema,
  createHoldResponseSchema,
  errorBodySchema,
} from '@app/contracts';
import type { Db } from '@app/database';
import { settleHold, type Settlement } from '@app/release';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

const RUNS = 50;
const SEATS = ['C-5-4', 'C-5-5'];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// T2: a confirm and an expiry race on a hold at its expiry time, 50 times. Each run ends with
// exactly one consistent result (R5): the booking exists and the hold keeps its seats, or the
// hold is expired and its seats are released. Never both, never neither. The hold is made and
// confirmed through the API (both instances); the expiry is both workers' job for it, run here
// with the running workers paused.
describe('T2: a confirm and an expiry race at the expiry time', () => {
  let db: Db;
  let redis: Redis;
  let workers: Workers;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    redis = openRedis();
    workers = connectWorkers();
    await workers.pause();
    eventId = await seededEventId();
  });
  afterAll(async () => {
    await resetBookingState(db);
    await workers.resume();
    await workers.close();
    await clearRateLimits(redis);
    await Promise.all([db.destroy(), redis.quit()]);
  });

  /** Which API instances answered: the run goes through both. */
  const instances = new Set<string | null>();

  async function hold(userId: string): Promise<string> {
    const response = await api('POST', `/events/${eventId}/holds`, {
      userId,
      body: { seatIds: SEATS },
    });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    instances.add(response.instance);
    return createHoldResponseSchema.parse(response.body).holdId;
  }

  /** Moves the hold so that it was created 10 minutes before an expiry `ms` from now. */
  async function expireIn(holdId: string, ms: number): Promise<void> {
    await sql`
      update holds
      set created_at = now() + make_interval(secs => ${ms / 1000}) - interval '10 minutes',
          expires_at = now() + make_interval(secs => ${ms / 1000})
      where id = ${holdId}::uuid`.execute(db);
  }

  /** POST /holds/:holdId/confirm: true for 200, false for 409 HOLD_EXPIRED; anything else fails. */
  async function confirm(holdId: string, userId: string): Promise<{ ok: boolean }> {
    const response = await api('POST', `/holds/${holdId}/confirm`, { userId });
    instances.add(response.instance);
    if (response.status === 200) {
      expect(confirmHoldResponseSchema.parse(response.body).seatIds).toEqual(SEATS);
      return { ok: true };
    }
    expect(response.status, JSON.stringify(response.body)).toBe(409);
    expect(errorBodySchema.parse(response.body).error.code).toBe('HOLD_EXPIRED');
    return { ok: false };
  }

  /**
   * The expiry worker's job for the hold. A job that finds the hold not yet due by the database
   * clock is retried, as BullMQ's backoff does.
   */
  async function expire(holdId: string): Promise<Settlement> {
    for (;;) {
      const settlement = await settleHold(db, holdId);
      if (settlement.status === 'done') return settlement;
      await pause(10);
    }
  }

  async function outcome(holdId: string) {
    const { rows } = await sql<{ status: string; bookings: number; claims: string[] }>`
      select h.status::text,
        (select count(*)::integer from bookings b where b.hold_id = h.id) as bookings,
        array(select s.label from hold_seats hs join seats s on s.id = hs.seat_id
              where hs.hold_id = h.id order by s.label) as claims
      from holds h where h.id = ${holdId}::uuid`.execute(db);
    return rows[0];
  }

  it(`ends each of ${RUNS} runs with exactly one consistent result (R5)`, async ({ annotate }) => {
    const tally = { booked: 0, released: 0 };
    for (let run = 0; run < RUNS; run++) {
      await resetBookingState(db);
      const userId = `t2-${run}`;
      const holdId = await hold(userId);
      await expireIn(holdId, 100);
      // From a little before the expiry to a little after it, so both sides win some runs.
      await pause(70 + (run % 7) * 10);

      // One confirm against both workers' expiry jobs for the hold, all at once.
      const [confirmed, ...expiries] = await Promise.all([
        confirm(holdId, userId),
        expire(holdId),
        expire(holdId),
      ]);
      const released = expiries.flatMap((e) => (e.status === 'done' ? e.released : []));
      const state = await outcome(holdId);

      if (confirmed.ok) {
        tally.booked += 1;
        expect(state, `run ${run}`).toEqual({ status: 'CONFIRMED', bookings: 1, claims: SEATS });
        expect(released, `run ${run}`).toEqual([]);
      } else {
        tally.released += 1;
        expect(state, `run ${run}`).toEqual({ status: 'EXPIRED', bookings: 0, claims: [] });
        expect(released, `run ${run}: released once, by one worker`).toEqual(SEATS);
      }
    }
    await annotate(`${tally.booked} runs booked, ${tally.released} runs expired and released`);
    expect(tally.booked + tally.released).toBe(RUNS);
    expect(instances).toEqual(new Set(['api-1', 'api-2']));
  });
});
