import { HEADERS, LIVE_HEARTBEAT, LIVE_HEARTBEAT_MS, seatListSchema } from '@app/contracts';
import type { Db } from '@app/database';
import { enqueueExpiry } from '@app/settlement';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { env } from '../support/env.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';
import { openViewer, type Viewer } from '../support/live.ts';
import { bookSectionExcept } from '../support/offers.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

/** The brief: seat statuses update within 2 seconds without reloading the page. */
const WITHIN_MS = 2000;

const ms = (value: number) => `${Math.round(value)} ms`;

// Live updates by server push (ASSUMPTIONS 4, docs/decisions/live-updates.md), end to end: page-like
// viewers on both API instances, changes made through either instance and by the running workers.
describe('live updates', () => {
  let db: Db;
  let redis: Redis;
  let workers: Workers;
  let eventId: string;
  const viewers: Viewer[] = [];

  const watch = async (userId: string, instance?: string) => {
    const viewer = await openViewer(eventId, userId, instance);
    viewers.push(viewer);
    return viewer;
  };
  const hold = async (userId: string, seatIds: string[]) => {
    const response = await api('POST', `/events/${eventId}/holds`, { userId, body: { seatIds } });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return { holdId: (response.body as { holdId: string }).holdId, instance: response.instance };
  };
  /** A fresh read of the map as `userId` sees it. */
  const freshMap = async (userId: string) =>
    seatListSchema.parse((await api('GET', `/events/${eventId}/seats`, { userId })).body);

  beforeAll(async () => {
    db = openDatabase();
    redis = openRedis();
    workers = connectWorkers();
    await workers.resume();
    eventId = await seededEventId();
  });
  beforeEach(async () => {
    await resetBookingState(db);
    await clearRateLimits(redis);
  });
  afterEach(() => {
    for (const viewer of viewers.splice(0)) viewer.close();
  });
  afterAll(async () => {
    await resetBookingState(db);
    await workers.close();
    redis.disconnect();
    await db.destroy();
  });

  it('streams through nginx with X-User-Id, sync first, unbuffered', async () => {
    const started = performance.now();
    const response = await fetch(`${env.apiUrl}/events/${eventId}/live`, {
      headers: { [HEADERS.userId]: 'stream-reader' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toMatch(/^text\/event-stream/);
    const reader = response.body!.getReader();
    const { value } = await reader.read();
    expect(new TextDecoder().decode(value)).toBe('event: sync\ndata: {}\n\n');
    expect(performance.now() - started).toBeLessThan(1000);
    await reader.cancel();

    const anonymous = await api('GET', `/events/${eventId}/live`, { userId: null });
    expect(anonymous.status).toBe(400);
    const unknown = await api('GET', '/events/00000000-0000-4000-8000-000000000000/live', {
      userId: 'stream-reader',
    });
    expect(unknown.status).toBe(404);
  });

  it('sends a hold made through one instance to viewers on both within 2 seconds', async ({
    annotate,
  }) => {
    const onApi1 = await watch('watcher-1', 'api-1');
    const onApi2 = await watch('watcher-2', 'api-2');
    const holder = await watch('holder');

    const started = performance.now();
    const made = await hold('holder', ['A-5-4', 'A-5-5']);
    for (const viewer of [onApi1, onApi2]) {
      const seen = await viewer.received(
        'seat',
        (e) => e.seatId === 'A-5-4' && e.status === 'held',
        started,
      );
      expect(seen.at - started).toBeLessThan(WITHIN_MS);
      await annotate(
        `hold through ${made.instance}, seen on ${viewer.instance} after ${ms(seen.at - started)}`,
      );
    }
    // One of the two watched from the instance that did not take the hold.
    expect([onApi1.instance, onApi2.instance]).toContain(
      made.instance === 'api-1' ? 'api-2' : 'api-1',
    );

    // The holder sees their own seats as mine, and hears that their own state changed.
    const mine = await holder.received(
      'seat',
      (e) => e.seatId === 'A-5-5' && e.status === 'mine',
      started,
    );
    expect(mine.at - started).toBeLessThan(WITHIN_MS);
    await holder.received('me', () => true, started);
    expect(onApi1.status('A-5-4')).toBe('held');
    expect(holder.status('A-5-4')).toBe('mine');
  });

  it('sends the release of an expired hold, by a worker, within 2 seconds of the expiry', async ({
    annotate,
  }) => {
    const holdId = await seedHold(db, {
      eventId,
      userId: 'holder',
      seatIds: ['B-2-2', 'B-2-3'],
      expiresInSeconds: 2,
    });
    const { rows } = await sql<{ ms: number }>`
      select (extract(epoch from expires_at - now()) * 1000)::integer as ms
      from holds where id = ${holdId}::uuid`.execute(db);
    const expiresAt = performance.now() + (rows[0]?.ms ?? 0);
    const viewer = await watch('watcher');
    const owner = await watch('holder');
    expect(viewer.status('B-2-2')).toBe('held');
    expect(owner.status('B-2-2')).toBe('mine');
    await enqueueExpiry(workers.queue, db, holdId);

    const freed = await viewer.received(
      'seat',
      (e) => e.seatId === 'B-2-2' && e.status === 'free',
      0,
      10_000,
    );
    expect(freed.at - expiresAt).toBeLessThan(WITHIN_MS);
    await annotate(`free ${ms(freed.at - expiresAt)} after the expiry`);
    // The owner's own state too: their page drops the hold.
    const told = await owner.received('me', () => true, expiresAt - 100);
    expect(told.at - expiresAt).toBeLessThan(WITHIN_MS);
    // A worker did it: the hold is marked and its seats released.
    const settled = await db
      .selectFrom('holds')
      .where('id', '=', holdId)
      .select([
        'status',
        sql<number>`(select count(*)::integer from hold_seats where hold_id = ${holdId}::uuid)`.as(
          'claims',
        ),
      ])
      .executeTakeFirstOrThrow();
    expect(settled).toEqual({ status: 'EXPIRED', claims: 0 });
  });

  it('sends the release of a cancelled hold, by a worker, within 2 seconds of the cancel', async ({
    annotate,
  }) => {
    // Section C is full but for the hold, and the queue wants 3: the cancel holds the seats back
    // for it, and the worker finds nobody fits 2 and puts them back on sale.
    await bookSectionExcept(db, eventId, 'C', ['C-3-4', 'C-3-5']);
    const { holdId } = await hold('holder', ['C-3-4', 'C-3-5']);
    await seedWaitingEntry(db, { eventId, userId: 'ann', section: 'C', count: 3 });
    const viewer = await watch('watcher');
    expect(viewer.status('C-3-4')).toBe('held');

    const cancelled = performance.now();
    expect((await api('DELETE', `/holds/${holdId}`, { userId: 'holder' })).status).toBe(204);
    const freed = await viewer.received(
      'seat',
      (e) => e.seatId === 'C-3-4' && e.status === 'free',
      cancelled,
    );
    expect(freed.at - cancelled).toBeLessThan(WITHIN_MS);
    await annotate(`free ${ms(freed.at - cancelled)} after the cancel`);
    const claims = await db
      .selectFrom('hold_seats')
      .where('hold_id', '=', holdId)
      .select(sql<number>`count(*)::integer`.as('n'))
      .executeTakeFirstOrThrow();
    expect(claims.n).toBe(0);
  });

  it('sends a waitlist user their offer within 2 seconds, and the queue behind them moves', async ({
    annotate,
  }) => {
    await bookSectionExcept(db, eventId, 'D', ['D-1-1', 'D-1-2']);
    const { holdId } = await hold('erin', ['D-1-1', 'D-1-2']);
    for (const userId of ['ann', 'bob']) {
      const joined = await api('POST', `/events/${eventId}/waitlist`, {
        userId,
        body: { section: 'D', count: 2 },
      });
      expect(joined.status).toBe(201);
    }
    const ann = await watch('ann');
    const bob = await watch('bob');
    expect(bob.me?.waitlist[0]?.position).toBe(2);

    const cancelled = performance.now();
    expect((await api('DELETE', `/holds/${holdId}`, { userId: 'erin' })).status).toBe(204);

    const offered = await ann.received(
      'read',
      (e) => e.me.activeHold?.fromWaitlist === true,
      cancelled,
    );
    expect(offered.at - cancelled).toBeLessThan(WITHIN_MS);
    await annotate(`offer on the page ${ms(offered.at - cancelled)} after the cancel`);
    expect(offered.me.activeHold?.seatIds).toEqual(['D-1-1', 'D-1-2']);
    // Its own countdown: a new 10-minute hold.
    const left = Date.parse(offered.me.activeHold?.expiresAt ?? '') - Date.now();
    expect(left).toBeGreaterThan(9 * 60_000);
    const mine = await ann.received(
      'seat',
      (e) => e.seatId === 'D-1-1' && e.status === 'mine',
      cancelled,
    );
    expect(mine.at - cancelled).toBeLessThan(WITHIN_MS);
    expect(bob.status('D-1-1')).toBe('held');

    // Bob does not fit what is left, but ann's offer moved him up.
    await bob.received('queue', (e) => e.section === 'D', cancelled);
    await bob.received('read', (e) => e.me.waitlist[0]?.position === 1, cancelled);
  });

  it('recovers the current state after a dropped connection', async () => {
    const viewer = await watch('watcher');
    expect(viewer.status('A-9-1')).toBe('free');

    const dropped = performance.now();
    viewer.cut();
    await viewer.received('status', (e) => e.status === 'reconnecting', dropped);
    // Changes while it is disconnected: nothing reaches it.
    await hold('holder', ['A-9-1', 'A-9-2']);
    const { holdId } = await hold('other', ['A-8-1', 'A-8-2']);
    expect((await api('DELETE', `/holds/${holdId}`, { userId: 'other' })).status).toBe(204);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(viewer.status('A-9-1')).toBe('free');

    const back = performance.now();
    viewer.reconnect();
    await viewer.received('status', (e) => e.status === 'live', back);
    await viewer.received('sync', () => true, back);
    await viewer.received('map', () => true, back);
    expect(viewer.status('A-9-1')).toBe('held');
    expect(viewer.status('A-8-1')).toBe('free');
    expect(viewer.seats).toEqual(await freshMap('watcher'));
  });

  it("keeps every viewer's map equal to a fresh read, mine included", async () => {
    const users = ['u1', 'u2', 'u3'];
    const watching = await Promise.all(users.map((u) => watch(u)));
    const started = performance.now();
    const a = await hold('u1', ['E-1-1', 'E-1-2']);
    const b = await hold('u2', ['E-2-1', 'E-2-2', 'E-2-3']);
    await hold('u3', ['E-3-5', 'E-3-6']);
    expect((await api('POST', `/holds/${a.holdId}/confirm`, { userId: 'u1' })).status).toBe(200);
    expect((await api('DELETE', `/holds/${b.holdId}`, { userId: 'u2' })).status).toBe(204);
    for (const viewer of watching)
      await viewer.received('seat', (e) => e.seatId === 'E-2-3' && e.status === 'free', started);
    // Let a worker's announcement of the cancel's settlement land too.
    await new Promise((resolve) => setTimeout(resolve, 500));
    for (const viewer of watching) expect(viewer.seats).toEqual(await freshMap(viewer.userId));
    expect(watching[0]?.status('E-1-1')).toBe('booked');
    expect(watching[2]?.status('E-3-5')).toBe('mine');
    expect(watching[0]?.status('E-3-5')).toBe('held');
  });

  it(
    'keeps an idle stream open with a heartbeat',
    async () => {
      const response = await fetch(`${env.apiUrl}/events/${eventId}/live`, {
        headers: { [HEADERS.userId]: 'idle' },
      });
      const started = performance.now();
      const reader = response.body!.getReader();
      const text = new TextDecoder();
      let received = '';
      while (!received.includes(LIVE_HEARTBEAT)) {
        const { value, done } = await reader.read();
        if (done) break;
        received += text.decode(value, { stream: true });
      }
      expect(performance.now() - started).toBeLessThan(LIVE_HEARTBEAT_MS + 2000);
      expect(received.startsWith('event: sync')).toBe(true);
      expect(received).toContain(LIVE_HEARTBEAT);
      await reader.cancel();
    },
    LIVE_HEARTBEAT_MS + 10_000,
  );
});
