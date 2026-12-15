import { errorBodySchema, meResponseSchema, waitlistEntrySchema } from '@app/contracts';
import type { Db } from '@app/database';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId, type ApiResponse } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

// POST /events/:eventId/waitlist and DELETE /waitlist/:entryId (ASSUMPTIONS 2.2 to 2.4, 2.9, 2.10).
// The workers are paused: their sweep would settle the ended holds these tests count seats by.
describe('waitlist', () => {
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
    await workers.resume();
    await workers.close();
    await db.destroy();
  });
  beforeEach(() => resetBookingState(db));

  const join = (userId: string | null, body: unknown) =>
    api('POST', `/events/${eventId}/waitlist`, { userId, body });
  const leave = (userId: string, entryId: string) =>
    api('DELETE', `/waitlist/${entryId}`, { userId });
  const errorCode = (response: ApiResponse) => errorBodySchema.parse(response.body).error.code;

  /** Books every seat of the section except `keepFree`, two bookings per row. */
  async function fillSection(section: string, keepFree: string[] = []): Promise<void> {
    for (let row = 1; row <= 10; row++)
      for (const half of [
        [1, 2, 3, 4, 5],
        [6, 7, 8, 9, 10],
      ]) {
        const seatIds = half
          .map((n) => `${section}-${row}-${n}`)
          .filter((s) => !keepFree.includes(s));
        if (seatIds.length > 0)
          await seedHold(db, {
            eventId,
            userId: `filler-${section}`,
            seatIds,
            status: 'CONFIRMED',
          });
      }
  }

  async function entryRows(userId: string) {
    return db
      .selectFrom('waitlist_entries')
      .where('user_id', '=', userId)
      .select(['id', 'section', 'seat_count', 'status'])
      .orderBy('queue_no')
      .execute();
  }

  describe('joining', () => {
    it('answers 201 with the entry and its position, and stores it as WAITING', async () => {
      await fillSection('E');
      const first = await join('alice', { section: 'E', count: 2 });
      expect(first.status).toBe(201);
      const entry = waitlistEntrySchema.strict().parse(first.body);
      expect(entry).toEqual({
        entryId: entry.entryId,
        section: 'E',
        count: 2,
        status: 'waiting',
        position: 1,
      });
      expect(await entryRows('alice')).toEqual([
        { id: entry.entryId, section: 'E', seat_count: 2, status: 'WAITING' },
      ]);

      const second = await join('bob', { section: 'E', count: 1 });
      expect(second.status).toBe(201);
      expect(waitlistEntrySchema.parse(second.body).position).toBe(2);
    });

    it.each([
      ['no body', undefined],
      ['no count', { section: 'E' }],
      ['no section', { count: 2 }],
      ['count 0', { section: 'E', count: 0 }],
      ['count 7', { section: 'E', count: 7 }],
      ['a fractional count', { section: 'E', count: 1.5 }],
      ['a count as text', { section: 'E', count: '2' }],
      ['a lower-case section', { section: 'e', count: 2 }],
      ['a section the event does not have', { section: 'F', count: 2 }],
      ['an array', [{ section: 'E', count: 2 }]],
    ])('answers 400 INVALID_REQUEST for %s', async (_, body) => {
      await fillSection('E');
      const response = await join('alice', body);
      expect(response.status).toBe(400);
      expect(errorCode(response)).toBe('INVALID_REQUEST');
      expect(await entryRows('alice')).toEqual([]);
    });

    it('answers 400 INVALID_REQUEST without X-User-Id', async () => {
      const response = await join(null, { section: 'E', count: 2 });
      expect(response.status).toBe(400);
      expect(errorCode(response)).toBe('INVALID_REQUEST');
    });

    it('answers 404 EVENT_NOT_FOUND for an unknown event', async () => {
      for (const id of ['00000000-0000-4000-8000-000000000000', 'not-a-uuid']) {
        const response = await api('POST', `/events/${id}/waitlist`, {
          userId: 'alice',
          body: { section: 'E', count: 2 },
        });
        expect(response.status).toBe(404);
        expect(errorCode(response)).toBe('EVENT_NOT_FOUND');
      }
    });

    it('answers 409 SEATS_AVAILABLE while the section has count free seats, and lets in one more', async () => {
      const fresh = await join('alice', { section: 'E', count: 6 });
      expect(fresh.status).toBe(409);
      expect(errorCode(fresh)).toBe('SEATS_AVAILABLE');

      await fillSection('E', ['E-3-4', 'E-7-9']);
      const two = await join('alice', { section: 'E', count: 2 });
      expect(two.status).toBe(409);
      expect(errorCode(two)).toBe('SEATS_AVAILABLE');
      expect(await entryRows('alice')).toEqual([]);

      const three = await join('alice', { section: 'E', count: 3 });
      expect(three.status).toBe(201);
    });

    it('counts free seats as seat_states does: an ended hold frees them, unless the queue holds them back', async () => {
      await fillSection('E', ['E-5-1', 'E-5-2', 'E-5-3']);
      // An expired hold in a section with no queue: its seats are free at once.
      await seedHold(db, {
        eventId,
        userId: 'carol',
        seatIds: ['E-5-1', 'E-5-2'],
        expiresInSeconds: -5,
      });
      const free = await join('alice', { section: 'E', count: 3 });
      expect(free.status).toBe(409);
      expect(errorCode(free)).toBe('SEATS_AVAILABLE');

      // Once someone waits, the same seats are held back for the queue and count as taken.
      await seedWaitingEntry(db, { eventId, userId: 'dave', section: 'E', count: 4 });
      const held = await join('alice', { section: 'E', count: 2 });
      expect(held.status).toBe(201);
      expect(waitlistEntrySchema.parse(held.body).position).toBe(2);
    });

    it('answers 409 ALREADY_ON_WAITLIST for a second waiting entry in the same or another section', async () => {
      await fillSection('D');
      await fillSection('E');
      expect((await join('alice', { section: 'E', count: 2 })).status).toBe(201);
      for (const body of [
        { section: 'E', count: 2 },
        { section: 'E', count: 4 },
        { section: 'D', count: 1 },
      ]) {
        const response = await join('alice', body);
        expect(response.status).toBe(409);
        expect(errorCode(response)).toBe('ALREADY_ON_WAITLIST');
      }
      expect(await entryRows('alice')).toHaveLength(1);
    });

    it('lets a user join again, at the back, once their entry stopped waiting', async () => {
      await fillSection('E');
      const first = waitlistEntrySchema.parse(
        (await join('alice', { section: 'E', count: 2 })).body,
      );
      await join('bob', { section: 'E', count: 2 });
      expect((await leave('alice', first.entryId)).status).toBe(204);
      const again = await join('alice', { section: 'E', count: 2 });
      expect(again.status).toBe(201);
      expect(waitlistEntrySchema.parse(again.body).position).toBe(2);

      await db
        .updateTable('waitlist_entries')
        .set({ status: 'OFFERED' })
        .where('user_id', '=', 'alice')
        .where('status', '=', 'WAITING')
        .execute();
      expect((await join('alice', { section: 'E', count: 1 })).status).toBe(201);
      expect((await entryRows('alice')).map((e) => e.status)).toEqual([
        'CANCELLED',
        'OFFERED',
        'WAITING',
      ]);
    });

    it('answers 409 ACTIVE_HOLD_EXISTS while the user holds seats, an offer included', async () => {
      await fillSection('E');
      await seedHold(db, { eventId, userId: 'alice', seatIds: ['A-1-1', 'A-1-2'] });
      const response = await join('alice', { section: 'E', count: 2 });
      expect(response.status).toBe(409);
      expect(errorCode(response)).toBe('ACTIVE_HOLD_EXISTS');
      expect(await entryRows('alice')).toEqual([]);

      const entryId = await seedWaitingEntry(db, { eventId, userId: 'bob', section: 'E' });
      await db
        .updateTable('waitlist_entries')
        .set({ status: 'OFFERED' })
        .where('id', '=', entryId)
        .execute();
      const offerId = await seedHold(db, { eventId, userId: 'bob', seatIds: ['B-1-1'] });
      await db
        .updateTable('holds')
        .set({ waitlist_entry_id: entryId })
        .where('id', '=', offerId)
        .execute();
      const offered = await join('bob', { section: 'E', count: 1 });
      expect(offered.status).toBe(409);
      expect(errorCode(offered)).toBe('ACTIVE_HOLD_EXISTS');
    });

    it('lets in a user whose hold the clock has passed, or who has only bookings', async () => {
      await fillSection('E');
      await seedHold(db, { eventId, userId: 'alice', seatIds: ['A-1-1'], expiresInSeconds: -1 });
      expect((await join('alice', { section: 'E', count: 1 })).status).toBe(201);

      await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-2-1'], status: 'CONFIRMED' });
      await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-2-2'], status: 'CANCELLED' });
      expect((await join('bob', { section: 'E', count: 1 })).status).toBe(201);
    });
  });

  describe('concurrent joins', () => {
    it('one user joining 20 times at once, over both instances, gets exactly one entry', async () => {
      for (let round = 0; round < 5; round++) {
        await resetBookingState(db);
        await fillSection('D');
        await fillSection('E');
        const responses = await Promise.all(
          Array.from({ length: 20 }, (_, i) =>
            join('racer', { section: i % 2 === 0 ? 'D' : 'E', count: 1 + (i % 6) }),
          ),
        );
        expect(new Set(responses.map((r) => r.instance)).size).toBe(2);
        const created = responses.filter((r) => r.status === 201);
        expect(created).toHaveLength(1);
        const refused = responses.filter((r) => r.status !== 201);
        expect(refused.map((r) => [r.status, errorCode(r)])).toEqual(
          refused.map(() => [409, 'ALREADY_ON_WAITLIST']),
        );
        const rows = await entryRows('racer');
        expect(rows).toHaveLength(1);
        expect(rows[0]?.id).toBe(waitlistEntrySchema.parse(created[0]?.body).entryId);
      }
    });

    it('50 users joining one section at once get positions 1 to 50, in queue order', async () => {
      await fillSection('E');
      const responses = await Promise.all(
        Array.from({ length: 50 }, (_, i) => join(`user-${i}`, { section: 'E', count: 1 })),
      );
      expect(responses.map((r) => r.status)).toEqual(responses.map(() => 201));
      expect(new Set(responses.map((r) => r.instance)).size).toBe(2);
      // queue_no is taken at insert but entries commit in any order, so the position a 201 reports
      // may miss an earlier entry still committing; the live position settles at the queue order.
      const { rows } = await sql<{ user_id: string }>`
        select user_id from waitlist_entries where section = 'E' order by queue_no`.execute(db);
      const positions = await Promise.all(
        rows.map(async (r) => {
          const me = meResponseSchema.parse((await api('GET', '/me', { userId: r.user_id })).body);
          return me.waitlist[0]?.position;
        }),
      );
      expect(positions).toEqual(rows.map((_, i) => i + 1));
    });
  });

  describe('leaving', () => {
    it("answers 204 for the user's own waiting entry and marks it CANCELLED", async () => {
      await fillSection('E');
      const { entryId } = waitlistEntrySchema.parse(
        (await join('alice', { section: 'E', count: 2 })).body,
      );
      const response = await leave('alice', entryId);
      expect(response.status).toBe(204);
      expect(response.body).toBeUndefined();
      expect((await entryRows('alice')).map((e) => e.status)).toEqual(['CANCELLED']);

      const again = await leave('alice', entryId);
      expect(again.status).toBe(409);
      expect(errorCode(again)).toBe('WAITLIST_ENTRY_NOT_ACTIVE');
    });

    it('answers 404 WAITLIST_ENTRY_NOT_FOUND for an unknown entry or another user’s, and changes nothing', async () => {
      const entryId = await seedWaitingEntry(db, { eventId, userId: 'alice', section: 'E' });
      for (const [userId, id] of [
        ['alice', '00000000-0000-4000-8000-000000000000'],
        ['alice', 'not-a-uuid'],
        ['bob', entryId],
        ['Alice', entryId],
      ] as const) {
        const response = await leave(userId, id);
        expect(response.status).toBe(404);
        expect(errorCode(response)).toBe('WAITLIST_ENTRY_NOT_FOUND');
      }
      expect((await entryRows('alice')).map((e) => e.status)).toEqual(['WAITING']);
    });

    it('answers 409 WAITLIST_ENTRY_NOT_ACTIVE for an offered entry, and keeps it offered', async () => {
      const entryId = await seedWaitingEntry(db, { eventId, userId: 'alice', section: 'E' });
      await db
        .updateTable('waitlist_entries')
        .set({ status: 'OFFERED' })
        .where('id', '=', entryId)
        .execute();
      const response = await leave('alice', entryId);
      expect(response.status).toBe(409);
      expect(errorCode(response)).toBe('WAITLIST_ENTRY_NOT_ACTIVE');
      expect((await entryRows('alice')).map((e) => e.status)).toEqual(['OFFERED']);
    });

    it('the same leave sent 10 times at once: one 204, the rest 409', async () => {
      const entryId = await seedWaitingEntry(db, { eventId, userId: 'alice', section: 'E' });
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => leave('alice', entryId)),
      );
      expect(responses.filter((r) => r.status === 204)).toHaveLength(1);
      expect(responses.filter((r) => r.status === 409)).toHaveLength(9);
    });
  });

  describe('position', () => {
    it('moves up when someone ahead leaves or gets an offer, and only within the section', async () => {
      const ids: Record<string, string> = {};
      for (const [userId, section] of [
        ['u1', 'E'],
        ['u2', 'D'],
        ['u3', 'E'],
        ['u4', 'E'],
        ['u5', 'E'],
      ] as const)
        ids[userId] = await seedWaitingEntry(db, { eventId, userId, section });

      const positionOf = async (userId: string) =>
        meResponseSchema.parse((await api('GET', '/me', { userId })).body).waitlist[0]?.position;
      const positions = async () =>
        Promise.all(['u1', 'u2', 'u3', 'u4', 'u5'].map((u) => positionOf(u)));

      expect(await positions()).toEqual([1, 1, 2, 3, 4]);

      expect((await leave('u3', ids.u3 ?? '')).status).toBe(204);
      expect(await positions()).toEqual([1, 1, null, 2, 3]);

      await db
        .updateTable('waitlist_entries')
        .set({ status: 'OFFERED' })
        .where('id', '=', ids.u1 ?? '')
        .execute();
      expect(await positions()).toEqual([null, 1, null, 1, 2]);
    });
  });
});
