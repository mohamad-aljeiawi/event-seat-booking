import { AppError } from '@app/contracts';
import type { Db } from '@app/database';
import { endHold, lockSeats, lockSeatsOfHold, openHold, releaseSeats } from '@app/seats';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { claimsOf, seedHold, seedWaitingEntry } from '../support/holds.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

// The shared hold lifecycle in @app/seats, called the way the API and the workers will call it,
// against the real database: how a hold begins, takes over ended claims, and leaves ACTIVE once.
// The workers are paused: their sweep would settle the ended holds these tests read.
describe('hold lifecycle', () => {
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

  /** What the holds API will do: lock the rows, then open the hold, in one transaction. */
  function hold(userId: string, seatIds: string[]) {
    return db.transaction().execute(async (tx) => {
      const locked = await lockSeats(tx, eventId, { rowsOf: seatIds });
      const seats = locked.filter((s) => seatIds.includes(s.seatId));
      return openHold(tx, { eventId, userId, seats });
    });
  }

  function end(holdId: string, outcome: 'CONFIRMED' | 'CANCELLED' | 'EXPIRED', userId?: string) {
    return db
      .transaction()
      .execute((tx) =>
        endHold(tx, userId === undefined ? { holdId } : { holdId, userId }, outcome),
      );
  }

  async function holdRow(holdId: string) {
    const { rows } = await sql<{
      status: string;
      lasts: string;
      ended_at_expiry: boolean | null;
      seat_ids: string[];
    }>`
      select status, (expires_at - created_at)::text as lasts, ended_at = expires_at as ended_at_expiry,
        seat_ids
      from holds where id = ${holdId}::uuid`.execute(db);
    return rows[0];
  }

  async function errorCode(promise: Promise<unknown>): Promise<string> {
    try {
      await promise;
    } catch (error) {
      if (error instanceof AppError) return error.code;
      throw error;
    }
    return 'NO_ERROR';
  }

  describe('openHold', () => {
    it('opens a hold that expires exactly 10 minutes after it was created (R4)', async () => {
      const opened = await hold('alice', ['A-1-1', 'A-1-2']);
      expect(opened.seatIds).toEqual(['A-1-1', 'A-1-2']);
      expect(await holdRow(opened.holdId)).toMatchObject({ status: 'ACTIVE', lasts: '00:10:00' });
      expect(await claimsOf(db, eventId, ['A-1-1', 'A-1-2'])).toEqual({
        'A-1-1': opened.holdId,
        'A-1-2': opened.holdId,
      });
    });

    it('refuses a seat another live hold has, and holds nothing (R3)', async () => {
      await hold('alice', ['A-1-1']);
      expect(await errorCode(hold('bob', ['A-1-1', 'A-1-2']))).toBe('SEAT_UNAVAILABLE');
      expect(await claimsOf(db, eventId, ['A-1-2'])).toEqual({});
    });

    it('refuses a second live hold for the same user (R2)', async () => {
      await hold('alice', ['A-1-1']);
      expect(await errorCode(hold('alice', ['A-3-1']))).toBe('ACTIVE_HOLD_EXISTS');
    });

    it("expires the user's own hold the clock has passed instead of counting it (R2)", async () => {
      const old = await seedHold(db, {
        eventId,
        userId: 'alice',
        seatIds: ['A-1-1'],
        expiresInSeconds: -1,
      });
      await hold('alice', ['A-3-1']);
      expect(await holdRow(old)).toMatchObject({ status: 'EXPIRED', ended_at_expiry: true });
    });

    it('takes over the claim of an ended hold in a section with no queue', async () => {
      const old = await seedHold(db, {
        eventId,
        userId: 'alice',
        seatIds: ['B-2-1', 'B-2-2'],
        expiresInSeconds: -1,
      });
      const opened = await hold('bob', ['B-2-1']);
      expect(await holdRow(old)).toMatchObject({
        status: 'EXPIRED',
        ended_at_expiry: true,
        seat_ids: ['B-2-1', 'B-2-2'],
      });
      // Only the seat taken changes hands; the other stays with the ended hold for the worker.
      expect(await claimsOf(db, eventId, ['B-2-1', 'B-2-2'])).toEqual({
        'B-2-1': opened.holdId,
        'B-2-2': old,
      });
    });

    it('takes over a cancelled hold too', async () => {
      await seedHold(db, { eventId, userId: 'alice', seatIds: ['B-2-1'], status: 'CANCELLED' });
      await expect(hold('bob', ['B-2-1'])).resolves.toMatchObject({ seatIds: ['B-2-1'] });
    });

    it('never takes seats held back for a queue (ASSUMPTIONS 2.5)', async () => {
      await seedWaitingEntry(db, { eventId, userId: 'carol', section: 'C' });
      await seedHold(db, { eventId, userId: 'alice', seatIds: ['C-1-1'], expiresInSeconds: -1 });
      expect(await errorCode(hold('bob', ['C-1-1']))).toBe('SEAT_UNAVAILABLE');
    });

    it('lets exactly one of many users take over the same ended claim (R1)', async () => {
      const old = await seedHold(db, {
        eventId,
        userId: 'alice',
        seatIds: ['D-5-5'],
        expiresInSeconds: -1,
      });
      const results = await Promise.allSettled(
        Array.from({ length: 30 }, (_, i) => hold(`user-${i}`, ['D-5-5'])),
      );
      const won = results.filter((r) => r.status === 'fulfilled');
      const lost = results.filter(
        (r) =>
          r.status === 'rejected' &&
          r.reason instanceof AppError &&
          r.reason.code === 'SEAT_UNAVAILABLE',
      );
      expect(won).toHaveLength(1);
      expect(lost).toHaveLength(29);
      const claims = await claimsOf(db, eventId, ['D-5-5']);
      expect(claims['D-5-5']).not.toBe(old);
      expect(claims['D-5-5']).toBe(won[0]?.status === 'fulfilled' ? won[0].value.holdId : null);
    });
  });

  describe('endHold', () => {
    it('leaves ACTIVE once: a second end finds it NOT_ACTIVE (R5)', async () => {
      const { holdId } = await hold('alice', ['A-1-1']);
      expect(await end(holdId, 'CONFIRMED', 'alice')).toEqual({ ok: true });
      expect(await end(holdId, 'CANCELLED', 'alice')).toEqual({ ok: false, reason: 'NOT_ACTIVE' });
      expect(await end(holdId, 'EXPIRED')).toEqual({ ok: false, reason: 'NOT_ACTIVE' });
    });

    it('does not expire a hold before its time, nor confirm one after it', async () => {
      const live = await hold('alice', ['A-1-1']);
      expect(await end(live.holdId, 'EXPIRED')).toEqual({ ok: false, reason: 'NOT_DUE' });
      const past = await seedHold(db, {
        eventId,
        userId: 'bob',
        seatIds: ['A-2-1'],
        expiresInSeconds: -1,
      });
      expect(await end(past, 'CONFIRMED', 'bob')).toEqual({ ok: false, reason: 'EXPIRED' });
      expect(await end(past, 'EXPIRED')).toEqual({ ok: true });
      expect(await holdRow(past)).toMatchObject({ status: 'EXPIRED', ended_at_expiry: true });
    });

    it("answers NOT_FOUND for another user's hold and for an id that is not one", async () => {
      const { holdId } = await hold('alice', ['A-1-1']);
      expect(await end(holdId, 'CANCELLED', 'bob')).toEqual({ ok: false, reason: 'NOT_FOUND' });
      expect(await end('not-a-uuid', 'CANCELLED', 'bob')).toEqual({
        ok: false,
        reason: 'NOT_FOUND',
      });
      expect(await holdRow(holdId)).toMatchObject({ status: 'ACTIVE' });
    });

    it('lets exactly one of a confirm and an expiry win at the expiry time (R5)', async () => {
      for (let run = 0; run < 20; run++) {
        await resetBookingState(db);
        const holdId = await seedHold(db, {
          eventId,
          userId: 'alice',
          seatIds: ['E-1-1'],
          expiresInSeconds: 0.2,
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        const [confirmed, expired] = await Promise.all([
          end(holdId, 'CONFIRMED', 'alice'),
          end(holdId, 'EXPIRED'),
        ]);
        expect([confirmed.ok, expired.ok].filter(Boolean)).toHaveLength(1);
        expect((await holdRow(holdId))?.status).toBe(confirmed.ok ? 'CONFIRMED' : 'EXPIRED');
      }
    });
  });

  describe('a confirm racing a take-over', () => {
    it('a confirm that began before the expiry wins; the take-over finds the seat booked', async () => {
      const holdId = await seedHold(db, {
        eventId,
        userId: 'alice',
        seatIds: ['E-2-1'],
        expiresInSeconds: 1,
      });
      let confirmed!: () => void;
      const confirmWritten = new Promise<void>((resolve) => (confirmed = resolve));

      // The confirm's transaction starts before the expiry and commits after it.
      const confirm = db.transaction().execute(async (tx) => {
        const result = await endHold(tx, { holdId, userId: 'alice' }, 'CONFIRMED');
        await tx.insertInto('bookings').values({ hold_id: holdId }).execute();
        confirmed();
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        return result;
      });
      await confirmWritten;
      await new Promise((resolve) => setTimeout(resolve, 1_200));

      // The clock has passed the expiry: seat_states shows the seat free, so bob may try it.
      const takeOver = errorCode(hold('bob', ['E-2-1']));
      expect(await confirm).toEqual({ ok: true });
      expect(await takeOver).toBe('SEAT_UNAVAILABLE');
      expect(await claimsOf(db, eventId, ['E-2-1'])).toEqual({ 'E-2-1': holdId });
      expect((await holdRow(holdId))?.status).toBe('CONFIRMED');
    });

    it('a take-over that comes first expires the hold; the confirm then fails', async () => {
      const holdId = await seedHold(db, {
        eventId,
        userId: 'alice',
        seatIds: ['E-3-1'],
        expiresInSeconds: -1,
      });
      const opened = await hold('bob', ['E-3-1']);
      expect(await end(holdId, 'CONFIRMED', 'alice')).toEqual({ ok: false, reason: 'NOT_ACTIVE' });
      expect(await claimsOf(db, eventId, ['E-3-1'])).toEqual({ 'E-3-1': opened.holdId });
    });
  });

  describe('releaseSeats', () => {
    it('releases only a hold that has ended, and never booked seats', async () => {
      const past = await seedHold(db, {
        eventId,
        userId: 'alice',
        seatIds: ['B-7-1', 'B-7-2'],
        expiresInSeconds: -1,
      });
      const booked = await seedHold(db, {
        eventId,
        userId: 'bob',
        seatIds: ['B-8-1'],
        status: 'CONFIRMED',
      });

      const release = (holdId: string) =>
        db.transaction().execute(async (tx) => {
          await lockSeatsOfHold(tx, holdId);
          return releaseSeats(tx, holdId);
        });

      // Past its expiry but still ACTIVE: expire it first.
      expect(await release(past)).toEqual([]);
      await end(past, 'EXPIRED');
      expect(await release(past)).toEqual(['B-7-1', 'B-7-2']);
      expect(await release(past)).toEqual([]);
      expect(await release(booked)).toEqual([]);
      expect(await claimsOf(db, eventId, ['B-7-1', 'B-7-2', 'B-8-1'])).toEqual({ 'B-8-1': booked });
      expect((await holdRow(past))?.seat_ids).toEqual(['B-7-1', 'B-7-2']);
    });
  });
});
