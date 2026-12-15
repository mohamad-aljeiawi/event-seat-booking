import type { Db } from '@app/database';
import { settleHold } from '@app/release';
import { endHold } from '@app/seats';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { claimsOf, seedHold, seedWaitingEntry } from '../support/holds.ts';
import { bookSectionExcept, entryOutcomes, r7Violations, seatRange } from '../support/offers.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

// What a worker does with released seats (R6, R7, ASSUMPTIONS 2.5 to 2.8), run directly with the
// docker workers paused: which seats an offer gets, who gets one, and when seats go back on sale.
describe('offers from released seats', () => {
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

  /** Section B full but for `alsoFree` and the seats of a hold that has just expired. */
  async function expiredHoldIn(seatIds: string[], alsoFree: string[] = []): Promise<string> {
    await bookSectionExcept(db, eventId, 'B', [...seatIds, ...alsoFree]);
    return seedHold(db, { eventId, userId: 'holder', seatIds, expiresInSeconds: -1 });
  }

  async function queue(...entries: [string, number][]): Promise<void> {
    for (const [userId, count] of entries) {
      await seedWaitingEntry(db, { eventId, userId, section: 'B', count });
    }
  }

  async function availability(seatIds: string[]): Promise<Record<string, string>> {
    const rows = await db
      .selectFrom('seat_states')
      .where('event_id', '=', eventId)
      .where('label', 'in', seatIds)
      .select(['label', 'availability'])
      .execute();
    return Object.fromEntries(rows.map((r) => [r.label, r.availability]));
  }

  async function holdOf(entryUser: string): Promise<string> {
    const { rows } = await sql<{ id: string }>`
      select h.id from holds h join waitlist_entries w on w.id = h.waitlist_entry_id
      where w.user_id = ${entryUser}`.execute(db);
    const id = rows[0]?.id;
    if (id === undefined) throw new Error(`${entryUser} has no offer`);
    return id;
  }

  it('offers seats next to each other in one row when a run exists', async () => {
    // B-2-9 comes first in row order, but alone: the run of 3 in row 5 wins.
    const holdId = await expiredHoldIn(seatRange('B-5-2', 'B-5-4'), ['B-2-9']);
    await queue(['ann', 3]);
    const settled = await settleHold(db, holdId);
    expect(settled).toMatchObject({
      status: 'done',
      released: ['B-5-2', 'B-5-3', 'B-5-4'],
      offers: [{ userId: 'ann', seatIds: ['B-5-2', 'B-5-3', 'B-5-4'] }],
    });
    const annHold = await holdOf('ann');
    expect(await claimsOf(db, eventId, ['B-5-2', 'B-5-3', 'B-5-4', 'B-2-9'])).toEqual({
      'B-5-2': annHold,
      'B-5-3': annHold,
      'B-5-4': annHold,
    });
  });

  it('falls back to any free seats in the section, nearest rows and lowest numbers first', async () => {
    const holdId = await expiredHoldIn(['B-5-2', 'B-6-7'], ['B-2-9', 'B-8-1']);
    await queue(['ann', 3]);
    expect(await settleHold(db, holdId)).toMatchObject({
      offers: [{ userId: 'ann', seatIds: ['B-2-9', 'B-5-2', 'B-6-7'] }],
    });
    expect(await availability(['B-8-1'])).toEqual({ 'B-8-1': 'FREE' });
  });

  it('skips an entry that does not fit; it keeps its place in the queue', async () => {
    const holdId = await expiredHoldIn(['B-5-2', 'B-5-3']);
    await queue(['ann', 4], ['bob', 2], ['cara', 1]);
    await settleHold(db, holdId);
    expect(await entryOutcomes(db, eventId)).toEqual([
      { user: 'ann', status: 'WAITING', position: 1, offered: null, offerStatus: null },
      {
        user: 'bob',
        status: 'OFFERED',
        position: null,
        offered: ['B-5-2', 'B-5-3'],
        offerStatus: 'ACTIVE',
      },
      // Nothing left for cara: she waits behind ann.
      { user: 'cara', status: 'WAITING', position: 2, offered: null, offerStatus: null },
    ]);
  });

  it('puts the seats back on sale at once when nobody in the queue fits', async () => {
    const holdId = await expiredHoldIn(['B-5-2', 'B-5-3']);
    await queue(['ann', 4]);
    // Before the worker: held back for the queue (ASSUMPTIONS 2.5).
    expect(await availability(['B-5-2', 'B-5-3'])).toEqual({
      'B-5-2': 'RELEASING',
      'B-5-3': 'RELEASING',
    });
    expect(await settleHold(db, holdId)).toEqual({
      status: 'done',
      released: ['B-5-2', 'B-5-3'],
      offers: [],
    });
    expect(await availability(['B-5-2', 'B-5-3'])).toEqual({ 'B-5-2': 'FREE', 'B-5-3': 'FREE' });
    expect(await claimsOf(db, eventId, ['B-5-2', 'B-5-3'])).toEqual({});
    expect((await entryOutcomes(db, eventId))[0]).toMatchObject({ user: 'ann', status: 'WAITING' });
  });

  it('gives one release to several entries in join order (ASSUMPTIONS 2.6)', async () => {
    const holdId = await expiredHoldIn(seatRange('B-5-1', 'B-5-6'));
    await queue(['ann', 2], ['bob', 4], ['cara', 1]);
    await settleHold(db, holdId);
    expect((await entryOutcomes(db, eventId)).map((e) => [e.user, e.status, e.offered])).toEqual([
      ['ann', 'OFFERED', ['B-5-1', 'B-5-2']],
      ['bob', 'OFFERED', ['B-5-3', 'B-5-4', 'B-5-5', 'B-5-6']],
      ['cara', 'WAITING', null],
    ]);
    expect(await r7Violations(db)).toEqual({ seats: [], entries: [] });
  });

  it('an offer is a normal 10-minute hold, marked as from the waitlist', async () => {
    const holdId = await expiredHoldIn(['B-5-2']);
    await queue(['ann', 1]);
    await settleHold(db, holdId);
    const { rows } = await sql<{ status: string; lasts: string; user_id: string }>`
      select status::text, (expires_at - created_at)::text as lasts, user_id
      from holds where waitlist_entry_id is not null`.execute(db);
    expect(rows).toEqual([{ status: 'ACTIVE', lasts: '00:10:00', user_id: 'ann' }]);
  });

  it('an offer that expires moves its seats to the next entry; the first stays offered', async () => {
    const holdId = await expiredHoldIn(['B-5-2', 'B-5-3']);
    await queue(['ann', 2], ['bob', 2]);
    await settleHold(db, holdId);
    const annHold = await holdOf('ann');

    expect(await settleHold(db, annHold)).toEqual({ status: 'not-due' });
    await sql`
      update holds set created_at = created_at - interval '10 minutes',
        expires_at = now() - interval '1 second'
      where id = ${annHold}::uuid`.execute(db);
    expect(await settleHold(db, annHold)).toMatchObject({
      released: ['B-5-2', 'B-5-3'],
      offers: [{ userId: 'bob', seatIds: ['B-5-2', 'B-5-3'] }],
    });
    expect(
      (await entryOutcomes(db, eventId)).map((e) => [e.user, e.status, e.offerStatus]),
    ).toEqual([
      ['ann', 'OFFERED', 'EXPIRED'],
      ['bob', 'OFFERED', 'ACTIVE'],
    ]);
  });

  it('a cancelled offer moves its seats to the next entry too', async () => {
    const holdId = await expiredHoldIn(['B-5-2']);
    await queue(['ann', 1], ['bob', 1]);
    await settleHold(db, holdId);
    const annHold = await holdOf('ann');
    await db
      .transaction()
      .execute((tx) => endHold(tx, { holdId: annHold, userId: 'ann' }, 'CANCELLED'));
    expect(await settleHold(db, annHold)).toMatchObject({
      offers: [{ userId: 'bob', seatIds: ['B-5-2'] }],
    });
  });

  it('gives each section its own queue when a hold spans two', async () => {
    await bookSectionExcept(db, eventId, 'A', ['A-3-3']);
    await bookSectionExcept(db, eventId, 'B', ['B-3-3']);
    const holdId = await seedHold(db, {
      eventId,
      userId: 'holder',
      seatIds: ['A-3-3', 'B-3-3'],
      expiresInSeconds: -1,
    });
    await seedWaitingEntry(db, { eventId, userId: 'ann', section: 'B', count: 1 });
    await seedWaitingEntry(db, { eventId, userId: 'bob', section: 'A', count: 1 });
    expect(await settleHold(db, holdId)).toMatchObject({
      released: ['A-3-3', 'B-3-3'],
      offers: [
        { userId: 'bob', seatIds: ['A-3-3'] },
        { userId: 'ann', seatIds: ['B-3-3'] },
      ],
    });
  });

  it("expires a waiting user's own old hold before offering, so R2 never blocks the offer", async () => {
    const holdId = await expiredHoldIn(['B-5-2']);
    await queue(['ann', 1]);
    const old = await seedHold(db, {
      eventId,
      userId: 'ann',
      seatIds: ['C-1-1'],
      expiresInSeconds: -1,
    });
    expect(await settleHold(db, holdId)).toMatchObject({ offers: [{ userId: 'ann' }] });
    const { rows } = await sql<{ status: string }>`
      select status::text from holds where id = ${old}::uuid`.execute(db);
    expect(rows).toEqual([{ status: 'EXPIRED' }]);
    // Its seat is still its own until its job releases it.
    expect(await claimsOf(db, eventId, ['C-1-1'])).toEqual({ 'C-1-1': old });
  });

  it("settles at once two holds whose owners wait in each other's section", async () => {
    // Each settlement expires the other's hold too: both lock the two holds in id order.
    for (let run = 0; run < 10; run++) {
      await resetBookingState(db);
      await bookSectionExcept(db, eventId, 'A', ['A-3-3']);
      await bookSectionExcept(db, eventId, 'B', ['B-3-3']);
      const inA = await seedHold(db, {
        eventId,
        userId: 'ann',
        seatIds: ['A-3-3'],
        expiresInSeconds: -1,
      });
      const inB = await seedHold(db, {
        eventId,
        userId: 'bob',
        seatIds: ['B-3-3'],
        expiresInSeconds: -1,
      });
      await seedWaitingEntry(db, { eventId, userId: 'ann', section: 'B', count: 1 });
      await seedWaitingEntry(db, { eventId, userId: 'bob', section: 'A', count: 1 });

      const [a, b] = await Promise.all([settleHold(db, inA), settleHold(db, inB)]);
      expect(a).toMatchObject({ offers: [{ userId: 'bob', seatIds: ['A-3-3'] }] });
      expect(b).toMatchObject({ offers: [{ userId: 'ann', seatIds: ['B-3-3'] }] });
    }
  });

  it('leaves a confirmed hold alone, and a live hold until its expiry', async () => {
    const booked = await seedHold(db, {
      eventId,
      userId: 'alice',
      seatIds: ['B-1-1'],
      status: 'CONFIRMED',
    });
    const live = await seedHold(db, { eventId, userId: 'bob', seatIds: ['B-1-5'] });
    expect(await settleHold(db, booked)).toEqual({ status: 'done', released: [], offers: [] });
    expect(await settleHold(db, live)).toEqual({ status: 'not-due' });
    expect(await claimsOf(db, eventId, ['B-1-1', 'B-1-5'])).toEqual({
      'B-1-1': booked,
      'B-1-5': live,
    });
  });

  it('releases a cancelled hold in a section with no queue, and nothing is offered', async () => {
    const holdId = await seedHold(db, {
      eventId,
      userId: 'alice',
      seatIds: ['E-1-1', 'E-1-2'],
      status: 'CANCELLED',
    });
    expect(await settleHold(db, holdId)).toEqual({
      status: 'done',
      released: ['E-1-1', 'E-1-2'],
      offers: [],
    });
    expect(await claimsOf(db, eventId, ['E-1-1', 'E-1-2'])).toEqual({});
  });
});
