import { errorBodySchema } from '@app/contracts';
import type { Db } from '@app/database';
import { RATE_LIMIT, rateKey } from '@app/holds';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId, type ApiResponse } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';

const USER = 't4-user';

// T4 (R8): at most 10 hold requests per user per minute, counted in Redis, so both API instances
// share one count. ASSUMPTIONS 3.1: every hold request counts, a sliding 60-second window,
// Retry-After in whole seconds until the oldest counted request leaves it.
describe('T4: rate limit on hold requests', () => {
  let db: Db;
  let redis: Redis;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    redis = openRedis();
    eventId = await seededEventId();
  });
  beforeEach(async () => {
    await resetBookingState(db);
    await clearRateLimits(redis);
  });
  afterAll(async () => {
    await resetBookingState(db);
    await clearRateLimits(redis);
    await Promise.all([db.destroy(), redis.quit()]);
  });

  function hold(seatIds: string[], userId = USER) {
    return api('POST', `/events/${eventId}/holds`, { userId, body: { seatIds } });
  }

  function expectRateLimited(r: ApiResponse, maxSeconds = 60) {
    expect(r.status).toBe(429);
    const retryAfter = Number(r.headers.get('retry-after'));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(maxSeconds);
    expect(errorBodySchema.parse(r.body).error).toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: retryAfter,
    });
    return retryAfter;
  }

  it('accepts exactly 10 of 15 requests sent at once over both instances; the rest get 429 with Retry-After', async () => {
    const responses = await Promise.all(Array.from({ length: 15 }, () => hold(['D-1-1'])));

    const accepted = responses.filter((r) => r.status !== 429);
    const limited = responses.filter((r) => r.status === 429);
    expect(accepted).toHaveLength(RATE_LIMIT);
    expect(limited).toHaveLength(5);
    for (const r of limited) expectRateLimited(r);
    // The first accepted one holds; the other 9 accepted are refused for R2, not for the limit.
    expect(accepted.map((r) => r.status).sort()).toEqual([201, ...Array(9).fill(409)]);

    // Each instance alone saw fewer than 11 requests: only a shared count refuses five.
    const instances = new Set(responses.map((r) => r.instance));
    expect([...instances].sort()).toEqual(['api-1', 'api-2']);
    expect(await redis.zcard(rateKey(USER))).toBe(RATE_LIMIT);
    expect(await db.selectFrom('holds').select('id').execute()).toHaveLength(1);
  });

  it('counts every hold request, refused ones too, and only that user’s', async () => {
    for (let i = 0; i < RATE_LIMIT; i++) {
      // Invalid bodies, unknown seats, the same seat again: all hold requests.
      const r = await hold(i % 2 === 0 ? [] : ['Z-1-1']);
      expect(r.status).toBe(400);
    }
    expectRateLimited(await hold(['D-1-1']));
    expect((await hold(['D-1-1'], 'another-user')).status).toBe(201);
  });

  it('slides: a request is accepted again once the oldest one is 60 seconds old by Redis’s clock', async () => {
    for (let i = 0; i < RATE_LIMIT; i++) expect((await hold(['Z-1-1'])).status).toBe(400);
    expect(expectRateLimited(await hold(['Z-1-1']))).toBeGreaterThanOrEqual(59);

    // Move the window's requests back in time, as if they had been sent earlier.
    const age = async (ms: number) => {
      const entries = await redis.zrange(rateKey(USER), 0, -1, 'WITHSCORES');
      for (let i = 0; i < entries.length; i += 2)
        await redis.zadd(rateKey(USER), Number(entries[i + 1]) - ms, entries[i] as string);
    };
    await age(58_000);
    expect(expectRateLimited(await hold(['Z-1-1']), 2)).toBeLessThanOrEqual(2);
    await age(2_500);
    expect((await hold(['D-1-1'])).status).toBe(201);
  });
});
