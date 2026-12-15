import { createDatabase } from '@app/core-db';
import type { Database, Db } from '@app/database';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { findDoubleBookings } from '../support/double-bookings.ts';
import { openDatabase } from '../support/db.ts';
import { env } from '../support/env.ts';

const SCRATCH = 'double_booking_check';
const EVENT = '00000000-0000-4000-8000-000000000001';

// The load script's double-booking check must find a double booking when one exists. The real
// schema cannot hold one (hold_seats has the seat as its primary key), so this builds copies of
// the tables without their keys in a scratch schema, writes double bookings into them, and runs
// the same query there.
describe('the load script’s double-booking check', () => {
  let admin: Db;
  let scratch: Db;

  beforeAll(async () => {
    admin = openDatabase();
    await sql`drop schema if exists ${sql.id(SCRATCH)} cascade`.execute(admin);
    await sql`create schema ${sql.id(SCRATCH)}`.execute(admin);
    // LIKE copies the columns only: no primary key, no unique, no foreign key, no trigger.
    for (const table of ['seats', 'holds', 'hold_seats', 'bookings'])
      await sql`create table ${sql.id(SCRATCH, table)} (like ${sql.id('public', table)})`.execute(
        admin,
      );
    const url = new URL(env.databaseUrl);
    url.searchParams.set('options', `-c search_path=${SCRATCH}`);
    scratch = createDatabase<Database>({
      connectionString: url.toString(),
      maxConnections: 1,
      applicationName: 'tests',
    });
  });
  beforeEach(async () => {
    await sql`truncate seats, holds, hold_seats, bookings`.execute(scratch);
    await sql`
      insert into seats (id, event_id, section, row_no, seat_no, label) values
        (1, ${EVENT}::uuid, 'A', 1, 1, 'A-1-1'),
        (2, ${EVENT}::uuid, 'A', 1, 2, 'A-1-2')`.execute(scratch);
  });
  afterAll(async () => {
    await scratch.destroy();
    await sql`drop schema if exists ${sql.id(SCRATCH)} cascade`.execute(admin);
    await admin.destroy();
  });

  async function hold(id: number, status: string, expiresIn: string, seats: number[]) {
    const holdId = `00000000-0000-4000-8000-0000000001${String(id).padStart(2, '0')}`;
    await sql`
      insert into holds (id, event_id, user_id, status, created_at, expires_at, seat_ids)
      values (${holdId}::uuid, ${EVENT}::uuid, ${`user-${id}`}, ${status}::public.hold_status,
        now() - interval '1 minute', now() + ${expiresIn}::interval, ${seats.map(String)})`.execute(
      scratch,
    );
    for (const seat of seats)
      await sql`insert into hold_seats (seat_id, hold_id) values (${seat}, ${holdId}::uuid)`.execute(
        scratch,
      );
    if (status === 'CONFIRMED')
      await sql`insert into bookings (id, hold_id, hold_status, created_at)
        values (gen_random_uuid(), ${holdId}::uuid, 'CONFIRMED', now())`.execute(scratch);
  }

  it('finds a seat in two bookings', async () => {
    await hold(1, 'CONFIRMED', '9 minutes', [1, 2]);
    await hold(2, 'CONFIRMED', '9 minutes', [2]);
    expect(await findDoubleBookings(scratch, EVENT)).toEqual([
      { seatId: 'A-1-2', claims: 2, bookings: 2 },
    ]);
  });

  it('finds a seat in a booking and a live hold, and in two live holds', async () => {
    await hold(1, 'CONFIRMED', '9 minutes', [1]);
    await hold(2, 'ACTIVE', '9 minutes', [1, 2]);
    await hold(3, 'ACTIVE', '9 minutes', [2]);
    expect(await findDoubleBookings(scratch, EVENT)).toEqual([
      { seatId: 'A-1-1', claims: 2, bookings: 1 },
      { seatId: 'A-1-2', claims: 2, bookings: 0 },
    ]);
  });

  it('does not count claims that have ended: expired by the clock, or cancelled', async () => {
    await hold(1, 'CONFIRMED', '9 minutes', [1]);
    await hold(2, 'ACTIVE', '-1 second', [1]);
    await hold(3, 'CANCELLED', '9 minutes', [1, 2]);
    await hold(4, 'ACTIVE', '9 minutes', [2]);
    expect(await findDoubleBookings(scratch, EVENT)).toEqual([]);
  });
});
