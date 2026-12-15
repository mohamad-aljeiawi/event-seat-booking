import { createHoldResponseSchema, errorBodySchema } from '@app/contracts';
import type { Db } from '@app/database';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { claimsOf } from '../support/holds.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';

const USERS = 200;
const SEAT = 'C-5-5';

// T1 (R1, R3): 200 different users hold the same seat at the same moment, through nginx, so the
// requests land on both API instances. The seat's row lock and hold_seats' primary key decide.
describe('T1: 200 users hold one seat at once', () => {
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
    await Promise.all([db.destroy(), redis.quit()]);
  });

  it('gives the seat to exactly one: one 201, 199 × 409 SEAT_UNAVAILABLE, one claim in the database', async () => {
    const responses = await Promise.all(
      Array.from({ length: USERS }, (_, i) =>
        api('POST', `/events/${eventId}/holds`, {
          userId: `t1-user-${i}`,
          body: { seatIds: [SEAT] },
        }),
      ),
    );

    const created = responses.filter((r) => r.status === 201);
    const refused = responses.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(refused).toHaveLength(USERS - 1);
    for (const r of refused)
      expect(errorBodySchema.parse(r.body).error).toMatchObject({
        code: 'SEAT_UNAVAILABLE',
        unavailable: [SEAT],
      });

    // Both instances took part, and each refused some: the race was decided across them.
    const byInstance = new Map<string, number[]>();
    for (const r of responses)
      byInstance.set(r.instance ?? '?', [...(byInstance.get(r.instance ?? '?') ?? []), r.status]);
    expect([...byInstance.keys()].sort()).toEqual(['api-1', 'api-2']);
    for (const statuses of byInstance.values()) expect(statuses).toContain(409);

    const winner = createHoldResponseSchema.parse(created[0]?.body);
    expect(await claimsOf(db, eventId, [SEAT])).toEqual({ [SEAT]: winner.holdId });
    const holds = await db.selectFrom('holds').select(['id', 'status']).execute();
    expect(holds).toEqual([{ id: winner.holdId, status: 'ACTIVE' }]);
  });
});
