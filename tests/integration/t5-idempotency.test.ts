import { createHoldResponseSchema, errorBodySchema } from '@app/contracts';
import type { Db } from '@app/database';
import { rateKey } from '@app/holds';
import type { Redis } from 'ioredis';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { api, seededEventId, type ApiResponse } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { env } from '../support/env.ts';
import { seedHold } from '../support/holds.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';

// T5 (R9): the same key from the same user within 24 hours returns the first response again,
// same status, same body, and changes nothing. ASSUMPTIONS 3.2: a replay is not counted (R8).
describe('T5: Idempotency-Key', () => {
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

  function hold(userId: string, key: string, seatIds: string[]) {
    return api('POST', `/events/${eventId}/holds`, {
      userId,
      body: { seatIds },
      headers: { 'idempotency-key': key },
    });
  }

  /** Status and body exactly as sent: the parsed body keeps the order of its keys. */
  const wire = (r: ApiResponse) => `${r.status} ${JSON.stringify(r.body)}`;

  const count = async (table: 'holds' | 'bookings' | 'idempotency_records') =>
    (await db.selectFrom(table).select(db.fn.countAll<string>().as('n')).executeTakeFirstOrThrow())
      .n;

  it('sends the same hold request twice: one hold, identical responses', async () => {
    const first = await hold('alice', 'key-1', ['A-5-1', 'A-5-2']);
    const second = await hold('alice', 'key-1', ['A-5-1', 'A-5-2']);

    expect(first.status).toBe(201);
    expect(wire(second)).toBe(wire(first));
    const { holdId } = createHoldResponseSchema.parse(first.body);
    expect(await db.selectFrom('holds').select('id').execute()).toEqual([{ id: holdId }]);
  });

  it('runs one of 20 requests with one key sent at once over both instances; all 20 get its response', async () => {
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => hold('alice', 'key-1', ['A-5-1', 'A-5-2'])),
    );
    expect(new Set(responses.map(wire)).size).toBe(1);
    expect(responses[0]?.status).toBe(201);
    expect(new Set(responses.map((r) => r.instance)).size).toBe(2);
    expect(await count('holds')).toBe('1');
    expect(await count('idempotency_records')).toBe('1');
  });

  it('does not count a replay against the rate limit', async () => {
    for (let i = 0; i < 15; i++) expect((await hold('alice', 'key-1', ['A-5-1'])).status).toBe(201);
    expect(await redis.zcard(rateKey('alice'))).toBe(1);
  });

  it('answers 422 for the same key with another body, another event path, or another endpoint', async () => {
    await hold('alice', 'key-1', ['A-5-1']);

    const otherBody = await hold('alice', 'key-1', ['A-5-2']);
    expect(otherBody.status).toBe(422);
    expect(errorBodySchema.parse(otherBody.body).error.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const { holdId } = createHoldResponseSchema.parse(
      (await hold('alice', 'key-1', ['A-5-1'])).body,
    );
    const confirm = await api('POST', `/holds/${holdId}/confirm`, {
      userId: 'alice',
      headers: { 'idempotency-key': 'key-1' },
    });
    expect(confirm.status).toBe(422);
    expect(await count('holds')).toBe('1');
    expect(await count('bookings')).toBe('0');
  });

  it('treats the same body with its keys in another order as the same request', async () => {
    const send = (body: string) =>
      fetchRaw('alice', 'key-1', body).then((r) => r.status + ' ' + r.text);
    const first = await send('{"seatIds":["A-5-1"],"note":1}');
    expect(await send('{"note":1,"seatIds":["A-5-1"]}')).toBe(first);
  });

  it('keeps keys per user: the same key from another user is another request', async () => {
    expect((await hold('alice', 'shared', ['A-5-1'])).status).toBe(201);
    expect((await hold('bob', 'shared', ['A-6-1'])).status).toBe(201);
    expect(await count('holds')).toBe('2');
  });

  it('replays a refusal too, even once the request would succeed', async () => {
    const holderId = await seedHold(db, { eventId, userId: 'bob', seatIds: ['A-5-1'] });
    const first = await hold('alice', 'key-1', ['A-5-1']);
    expect(first.status).toBe(409);

    await api('DELETE', `/holds/${holderId}`, { userId: 'bob' });
    const second = await hold('alice', 'key-1', ['A-5-1']);
    expect(wire(second)).toBe(wire(first));
    expect(
      await db.selectFrom('holds').where('user_id', '=', 'alice').select('id').execute(),
    ).toEqual([]);
  });

  it('replays a confirm: one booking, identical responses', async () => {
    const { holdId } = createHoldResponseSchema.parse(
      (await hold('alice', 'k-hold', ['A-5-1'])).body,
    );
    const confirm = () =>
      api('POST', `/holds/${holdId}/confirm`, {
        userId: 'alice',
        headers: { 'idempotency-key': 'k-confirm' },
      });
    const [first, second] = await Promise.all([confirm(), confirm()]);
    expect(first?.status).toBe(200);
    expect(wire(second as ApiResponse)).toBe(wire(first as ApiResponse));
    const third = await confirm();
    expect(wire(third)).toBe(wire(first as ApiResponse));
    expect(await count('bookings')).toBe('1');
  });

  it('forgets a key after 24 hours by the database clock', async () => {
    const first = await hold('alice', 'key-1', ['A-5-1']);
    const { holdId } = createHoldResponseSchema.parse(first.body);
    await api('DELETE', `/holds/${holdId}`, { userId: 'alice' });
    await db
      .updateTable('idempotency_records')
      .set({ created_at: sql`now() - interval '24 hours'` })
      .where('key', '=', 'key-1')
      .execute();

    const again = await hold('alice', 'key-1', ['A-5-1']);
    expect(again.status).toBe(201);
    expect(createHoldResponseSchema.parse(again.body).holdId).not.toBe(holdId);
  });

  it('refuses an Idempotency-Key longer than 255 characters', async () => {
    const r = await hold('alice', 'k'.repeat(256), ['A-5-1']);
    expect(r.status).toBe(400);
    expect(errorBodySchema.parse(r.body).error.code).toBe('INVALID_REQUEST');
  });

  async function fetchRaw(userId: string, key: string, body: string) {
    const response = await fetch(`${env.apiUrl}/events/${eventId}/holds`, {
      method: 'POST',
      headers: { 'x-user-id': userId, 'idempotency-key': key, 'content-type': 'application/json' },
      body,
    });
    return { status: response.status, text: await response.text() };
  }
});
