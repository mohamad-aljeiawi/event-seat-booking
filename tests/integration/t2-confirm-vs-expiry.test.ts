import type { Db } from '@app/database';
import { settleHold, type Settlement } from '@app/release';
import { endHold, lockUser, type EndHoldResult } from '@app/seats';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { seedHold } from '../support/holds.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

const RUNS = 50;
const SEATS = ['C-5-4', 'C-5-5'];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// T2: a confirm and an expiry race on a hold at its expiry time, 50 times. Each run ends with
// exactly one consistent result (R5): the booking exists and the hold keeps its seats, or the
// hold is expired and its seats are released. Never both, never neither.
describe('T2: a confirm and an expiry race at the expiry time', () => {
  let db: Db;
  let workers: Workers;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    workers = connectWorkers();
    await workers.pause();
    eventId = await seededEventId();
  });
  afterAll(async () => {
    await resetBookingState(db);
    await workers.resume();
    await workers.close();
    await db.destroy();
  });

  /** The confirm operation of POST /holds/:holdId/confirm: the user's lock, then the hold. */
  function confirm(holdId: string, userId: string): Promise<EndHoldResult> {
    return db.transaction().execute(async (tx) => {
      await lockUser(tx, userId);
      const result = await endHold(tx, { holdId, userId }, 'CONFIRMED');
      if (result.ok) await tx.insertInto('bookings').values({ hold_id: holdId }).execute();
      return result;
    });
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
      const holdId = await seedHold(db, {
        eventId,
        userId,
        seatIds: SEATS,
        expiresInSeconds: 0.1,
      });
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
        // Too late by the clock, or the expiry had already marked it.
        expect(['EXPIRED', 'NOT_ACTIVE'], `run ${run}`).toContain(confirmed.reason);
        expect(state, `run ${run}`).toEqual({ status: 'EXPIRED', bookings: 0, claims: [] });
        expect(released, `run ${run}: released once, by one worker`).toEqual(SEATS);
      }
    }
    await annotate(`${tally.booked} runs booked, ${tally.released} runs expired and released`);
    expect(tally.booked + tally.released).toBe(RUNS);
  });
});
