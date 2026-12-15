import {
  confirmHoldResponseSchema,
  createHoldResponseSchema,
  errorBodySchema,
  seatListSchema,
} from '@app/contracts';
import type { Db } from '@app/database';
import { createSettlementQueue, settleJobId, type SettlementQueue } from '@app/settlement';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId, type ApiResponse } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { claimsOf, seedHold, seedWaitingEntry } from '../support/holds.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';

// The three hold endpoints through nginx, exactly as the brief and ASSUMPTIONS write them.
describe('holds API', () => {
  let db: Db;
  let redis: Redis;
  let queue: SettlementQueue;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    redis = openRedis();
    queue = createSettlementQueue(redis);
    eventId = await seededEventId();
  });
  beforeEach(async () => {
    await resetBookingState(db);
    await clearRateLimits(redis);
  });
  afterAll(async () => {
    await resetBookingState(db);
    await clearRateLimits(redis);
    await queue.close();
    await Promise.all([db.destroy(), redis.quit()]);
  });

  const hold = (userId: string, body: unknown, path = `/events/${eventId}/holds`) =>
    api('POST', path, { userId, body });
  const confirm = (userId: string, holdId: string) =>
    api('POST', `/holds/${holdId}/confirm`, { userId });
  const cancel = (userId: string, holdId: string) => api('DELETE', `/holds/${holdId}`, { userId });

  async function held(userId: string, seatIds: string[]): Promise<string> {
    const r = await hold(userId, { seatIds });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return createHoldResponseSchema.parse(r.body).holdId;
  }

  function refusal(r: ApiResponse, status: number, code: string) {
    expect(r.status, JSON.stringify(r.body)).toBe(status);
    const { error } = errorBodySchema.strict().parse(r.body);
    expect(error.code).toBe(code);
    return error;
  }

  async function statusesOf(userId: string, seatIds: string[]) {
    const seats = seatListSchema.parse(
      (await api('GET', `/events/${eventId}/seats`, { userId })).body,
    );
    return Object.fromEntries(
      seats.filter((s) => seatIds.includes(s.seatId)).map((s) => [s.seatId, s.status]),
    );
  }

  /** Moves a hold to its expiry time by the database clock, as if 10 minutes had passed. */
  async function reachExpiry(holdId: string) {
    await sql`update holds set created_at = now() - interval '10 minutes', expires_at = now()
              where id = ${holdId}::uuid`.execute(db);
  }

  describe('POST /events/:eventId/holds', () => {
    it('holds the seats for exactly 10 minutes by the database clock', async () => {
      const r = await hold('alice', { seatIds: ['A-1-2', 'A-1-1'] });
      expect(r.status).toBe(201);
      const body = createHoldResponseSchema.strict().parse(r.body);
      expect(body).toMatchObject({ seatIds: ['A-1-1', 'A-1-2'], status: 'active' });
      const { rows } = await sql<{ lasts: string; expires_at: Date }>`
        select (expires_at - created_at)::text as lasts, expires_at from holds
        where id = ${body.holdId}::uuid`.execute(db);
      expect(rows[0]?.lasts).toBe('00:10:00');
      expect(rows[0]?.expires_at.toISOString()).toBe(body.expiresAt);
      expect(await statusesOf('alice', ['A-1-1', 'A-1-2'])).toEqual({
        'A-1-1': 'mine',
        'A-1-2': 'mine',
      });
      expect(await statusesOf('bob', ['A-1-1'])).toEqual({ 'A-1-1': 'held' });
    });

    it('hands the new hold to the workers: an expiry job at its expiry time', async () => {
      const holdId = await held('alice', ['A-1-1']);
      const job = await queue.getJob(settleJobId('expire', holdId));
      expect(job?.data).toEqual({ holdId });
      expect(job?.opts.delay).toBeGreaterThan(590_000);
    });

    it('answers 400 INVALID_REQUEST for no seats, more than 6, duplicates, unknown or malformed ids', async () => {
      const bodies = [
        { seatIds: [] },
        { seatIds: ['A-1-1', 'A-1-2', 'A-1-3', 'A-1-4', 'A-1-5', 'A-1-6', 'A-1-7'] },
        { seatIds: ['A-1-1', 'A-1-1'] },
        { seatIds: ['F-1-1'] },
        { seatIds: ['A-11-1'] },
        { seatIds: ['A-1-11'] },
        { seatIds: ['b-4-7'] },
        { seats: ['A-1-1'] },
        undefined,
      ];
      for (const body of bodies) refusal(await hold('alice', body), 400, 'INVALID_REQUEST');
      expect(await db.selectFrom('holds').select('id').execute()).toEqual([]);
    });

    it('answers every 400 before any 409: a wrong request says so first', async () => {
      await held('alice', ['A-1-1']);
      await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-2-1'] });
      const refused = await hold('alice', { seatIds: ['A-2-1', 'F-1-1'] });
      expect(refusal(refused, 400, 'INVALID_REQUEST').message).toContain('F-1-1');

      await seedWaitingEntry(db, { eventId, userId: 'carol', section: 'E' });
      refusal(await hold('carol', { seatIds: ['A-11-1'] }), 400, 'INVALID_REQUEST');
      refusal(await hold('carol', { seatIds: ['A-1-1', 'A-1-1'] }), 400, 'INVALID_REQUEST');
    });

    it('answers 404 EVENT_NOT_FOUND for an unknown event', async () => {
      for (const id of ['nope', '00000000-0000-4000-8000-000000000000'])
        refusal(
          await hold('alice', { seatIds: ['A-1-1'] }, `/events/${id}/holds`),
          404,
          'EVENT_NOT_FOUND',
        );
    });

    it('holds nothing when one seat is not free, and lists it (R3)', async () => {
      await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-1-3'] });
      await seedHold(db, { eventId, userId: 'carol', seatIds: ['A-1-5'], status: 'CONFIRMED' });
      const error = refusal(
        await hold('alice', { seatIds: ['A-1-1', 'A-1-2', 'A-1-3', 'A-1-4', 'A-1-5'] }),
        409,
        'SEAT_UNAVAILABLE',
      );
      expect(error.unavailable).toEqual(['A-1-3', 'A-1-5']);
      expect(error.message).toBe('Seats A-1-3 and A-1-5 are not free');
      expect(await claimsOf(db, eventId, ['A-1-1', 'A-1-2', 'A-1-4'])).toEqual({});
    });

    it('answers 409 ACTIVE_HOLD_EXISTS for a second hold of the same user (R2)', async () => {
      await held('alice', ['A-1-1']);
      refusal(await hold('alice', { seatIds: ['B-1-1'] }), 409, 'ACTIVE_HOLD_EXISTS');
    });

    it('lets the user hold again once their hold has expired, confirmed or been cancelled', async () => {
      await reachExpiry(await held('alice', ['A-1-1']));
      expect((await confirm('alice', await held('alice', ['A-2-1']))).status).toBe(200);
      expect((await cancel('alice', await held('alice', ['A-3-1']))).status).toBe(204);
      await held('alice', ['A-4-1']);
    });

    it('answers 409 ON_WAITLIST while the user waits (ASSUMPTIONS 2.4)', async () => {
      await seedWaitingEntry(db, { eventId, userId: 'alice', section: 'E' });
      refusal(await hold('alice', { seatIds: ['A-1-1'] }), 409, 'ON_WAITLIST');
    });
  });

  describe('the gap rule (ASSUMPTIONS 1.1)', () => {
    /** Row B-4 with only seats 2, 3 and 4 free. */
    async function runOfThree() {
      await seedHold(db, { eventId, userId: 'x1', seatIds: ['B-4-1'] });
      await seedHold(db, {
        eventId,
        userId: 'x2',
        seatIds: ['B-4-5', 'B-4-6', 'B-4-7', 'B-4-8', 'B-4-9', 'B-4-10'],
      });
    }

    it('refuses the middle of a free run of three, with the brief’s alternatives', async () => {
      await runOfThree();
      const error = refusal(await hold('alice', { seatIds: ['B-4-3'] }), 409, 'SEAT_GAP');
      expect(error.isolated).toEqual(['B-4-2', 'B-4-4']);
      expect(error.alternatives).toEqual([['B-4-2'], ['B-4-4']]);
      expect(await claimsOf(db, eventId, ['B-4-3'])).toEqual({});
    });

    it('accepts either end of the run, and the whole run', async () => {
      await runOfThree();
      await cancel('alice', await held('alice', ['B-4-2']));
      await cancel('alice', await held('alice', ['B-4-4']));
      await held('alice', ['B-4-2', 'B-4-3', 'B-4-4']);
    });

    it('lets a user take one seat of a free pair', async () => {
      await seedHold(db, { eventId, userId: 'x1', seatIds: ['B-5-3', 'B-5-4', 'B-5-5', 'B-5-6'] });
      await seedHold(db, { eventId, userId: 'x2', seatIds: ['B-5-7', 'B-5-8', 'B-5-9', 'B-5-10'] });
      await held('alice', ['B-5-1']);
    });

    it('does not block a hold over an isolated seat it did not create', async () => {
      await seedHold(db, { eventId, userId: 'x1', seatIds: ['B-6-2'] });
      await held('alice', ['B-6-5', 'B-6-6']);
    });

    it('gives each broken row its own alternatives, in row order', async () => {
      const error = refusal(await hold('alice', { seatIds: ['E-2-2', 'E-1-2'] }), 409, 'SEAT_GAP');
      expect(error.isolated).toEqual(['E-1-1', 'E-2-1']);
      expect(error.alternatives).toEqual([
        ['E-1-1'],
        ['E-1-3'],
        ['E-1-4'],
        ['E-2-1'],
        ['E-2-3'],
        ['E-2-4'],
      ]);
    });

    it('never lets two holds that are each fine alone leave an isolated seat together', async () => {
      // Row C-7 with seats 1 to 5 free. [1, 2] alone leaves 3–5; [4, 5] alone leaves 1–3; both
      // together would leave 3 alone. The row is locked, so the second sees the first.
      for (let round = 0; round < 10; round++) {
        await resetBookingState(db);
        await clearRateLimits(redis);
        await seedHold(db, {
          eventId,
          userId: 'x1',
          seatIds: ['C-7-6', 'C-7-7', 'C-7-8', 'C-7-9', 'C-7-10'],
        });
        const [a, b] = await Promise.all([
          hold('alice', { seatIds: ['C-7-1', 'C-7-2'] }),
          hold('bob', { seatIds: ['C-7-4', 'C-7-5'] }),
        ]);
        const results = [a, b] as ApiResponse[];
        expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
        const loser = results.find((r) => r.status === 409) as ApiResponse;
        expect(refusal(loser, 409, 'SEAT_GAP').isolated).toEqual(['C-7-3']);
      }
    });
  });

  describe('POST /holds/:holdId/confirm', () => {
    it('turns the hold into a booking (R5)', async () => {
      const holdId = await held('alice', ['A-1-1', 'A-1-2']);
      const r = await confirm('alice', holdId);
      expect(r.status).toBe(200);
      const body = confirmHoldResponseSchema.strict().parse(r.body);
      expect(body.seatIds).toEqual(['A-1-1', 'A-1-2']);
      const booking = await db
        .selectFrom('bookings')
        .innerJoin('holds', 'holds.id', 'bookings.hold_id')
        .select(['bookings.id', 'holds.status'])
        .executeTakeFirst();
      expect(booking).toEqual({ id: body.bookingId, status: 'CONFIRMED' });
      expect(await statusesOf('bob', ['A-1-1', 'A-1-2'])).toEqual({
        'A-1-1': 'booked',
        'A-1-2': 'booked',
      });
    });

    it('answers 404 HOLD_NOT_FOUND for an unknown hold, or another user’s', async () => {
      const holdId = await held('alice', ['A-1-1']);
      for (const [userId, id] of [
        ['bob', holdId],
        ['alice', '00000000-0000-4000-8000-000000000000'],
        ['alice', 'not-a-uuid'],
      ] as const)
        refusal(await confirm(userId, id), 404, 'HOLD_NOT_FOUND');
      expect(await db.selectFrom('bookings').select('id').execute()).toEqual([]);
    });

    it('answers 409 HOLD_EXPIRED once the clock passes the expiry, marked or not', async () => {
      const holdId = await held('alice', ['A-1-1']);
      await reachExpiry(holdId);
      refusal(await confirm('alice', holdId), 409, 'HOLD_EXPIRED');
      await sql`update holds set status = 'EXPIRED', ended_at = expires_at where id = ${holdId}::uuid`.execute(
        db,
      );
      refusal(await confirm('alice', holdId), 409, 'HOLD_EXPIRED');
      expect(await db.selectFrom('bookings').select('id').execute()).toEqual([]);
    });

    it('answers 409 HOLD_NOT_ACTIVE for a confirmed or cancelled hold', async () => {
      const confirmed = await held('alice', ['A-1-1']);
      await confirm('alice', confirmed);
      refusal(await confirm('alice', confirmed), 409, 'HOLD_NOT_ACTIVE');
      const cancelled = await held('alice', ['A-2-1']);
      await cancel('alice', cancelled);
      refusal(await confirm('alice', cancelled), 409, 'HOLD_NOT_ACTIVE');
      expect(await db.selectFrom('bookings').select('id').execute()).toHaveLength(1);
    });
  });

  describe('DELETE /holds/:holdId', () => {
    it('cancels: 204, the seats are free at once, and the hold goes to the workers (R6)', async () => {
      const holdId = await held('alice', ['A-1-1', 'A-1-2']);
      const r = await cancel('alice', holdId);
      expect(r.status).toBe(204);
      expect(r.body).toBeUndefined();
      expect(await statusesOf('bob', ['A-1-1', 'A-1-2'])).toEqual({
        'A-1-1': 'free',
        'A-1-2': 'free',
      });
      const { status } = await db
        .selectFrom('holds')
        .where('id', '=', holdId)
        .select('status')
        .executeTakeFirstOrThrow();
      expect(status).toBe('CANCELLED');
      // The settle job, unless a worker has already run it and released the seats.
      const job = await queue.getJob(settleJobId('cancel', holdId));
      const claims = await claimsOf(db, eventId, ['A-1-1', 'A-1-2']);
      expect(job?.data ?? (Object.keys(claims).length === 0 ? { holdId } : undefined)).toEqual({
        holdId,
      });
      await held('bob', ['A-1-1', 'A-1-2']);
    });

    it('answers 404 HOLD_NOT_FOUND for an unknown hold, or another user’s', async () => {
      const holdId = await held('alice', ['A-1-1']);
      refusal(await cancel('bob', holdId), 404, 'HOLD_NOT_FOUND');
      refusal(await cancel('alice', 'not-a-uuid'), 404, 'HOLD_NOT_FOUND');
      expect(await statusesOf('alice', ['A-1-1'])).toEqual({ 'A-1-1': 'mine' });
    });

    it('answers 409 HOLD_NOT_ACTIVE for a cancelled, confirmed or expired hold, and changes nothing', async () => {
      const cancelled = await held('alice', ['A-1-1']);
      await cancel('alice', cancelled);
      refusal(await cancel('alice', cancelled), 409, 'HOLD_NOT_ACTIVE');

      const confirmed = await held('alice', ['A-2-1']);
      await confirm('alice', confirmed);
      refusal(await cancel('alice', confirmed), 409, 'HOLD_NOT_ACTIVE');

      const expired = await held('alice', ['A-3-1']);
      await reachExpiry(expired);
      refusal(await cancel('alice', expired), 409, 'HOLD_NOT_ACTIVE');
      const { status } = await db
        .selectFrom('holds')
        .where('id', '=', expired)
        .select('status')
        .executeTakeFirstOrThrow();
      expect(status).toBe('ACTIVE');
    });
  });
});
