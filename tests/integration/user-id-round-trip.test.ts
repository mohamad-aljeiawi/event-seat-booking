import type { Db } from '@app/database';
import { seatListSchema } from '@app/contracts';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { api, seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';

// A name sent percent-encoded must reach the API as exactly the same characters: a hold stored
// under the name shows as "mine" only to a request carrying that exact name.
describe('X-User-Id round-trips every script exactly', () => {
  let db: Db;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    eventId = await seededEventId();
    await resetBookingState(db);
  });
  afterAll(async () => {
    await resetBookingState(db);
    await db.destroy();
  });

  const names = ['محمد الجعيوي', '山田太郎', 'José', 'Zoë 🎟️', 'alice'];

  it.each(names.map((name, i) => [name, `C-1-${i + 1}`]))('%s', async (name, seatId) => {
    const { id } = await db
      .insertInto('holds')
      .values({
        event_id: eventId,
        user_id: name,
        expires_at: sql<Date>`now() + interval '10 minutes'`,
        seat_ids: [seatId],
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`insert into hold_seats select id, ${id}::uuid from seats where label = ${seatId}`.execute(
      db,
    );

    const mine = await api('GET', `/events/${eventId}/seats`, { userId: name });
    expect(seatListSchema.parse(mine.body).find((s) => s.seatId === seatId)?.status).toBe('mine');

    // The same name in another Unicode normalization is another user.
    const other = await api('GET', `/events/${eventId}/seats`, {
      userId: name.normalize('NFD') === name ? `${name}x` : name.normalize('NFD'),
    });
    expect(seatListSchema.parse(other.body).find((s) => s.seatId === seatId)?.status).toBe('held');
  });
});
