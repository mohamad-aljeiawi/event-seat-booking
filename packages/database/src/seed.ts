import { sql } from 'kysely';

import type { Db } from './schema.ts';

/** The one event the brief asks for, with sections A to E, 10 rows of 10 seats each. */
export const SEEDED_EVENT = {
  id: '7c0f3a52-9d1e-4b6a-8f25-3e4d5c6b7a81',
  name: 'Summer Concert',
  /** Wall-clock time at the venue; the database turns it into UTC with its own time zone data. */
  localStart: '2027-06-20 20:00',
  timezone: 'Asia/Amman',
  sections: ['A', 'B', 'C', 'D', 'E'],
  rowsPerSection: 10,
  seatsPerRow: 10,
} as const;

export interface SeedReport {
  eventCreated: boolean;
  seatsCreated: number;
}

/** Creates the event and its seats, all free. Running it again changes nothing. */
export async function seed(db: Db): Promise<SeedReport> {
  const e = SEEDED_EVENT;
  return db.transaction().execute(async (tx) => {
    const created = await tx
      .insertInto('events')
      .values({
        id: e.id,
        name: e.name,
        starts_at: sql<Date>`${e.localStart}::timestamp at time zone ${e.timezone}`,
        timezone: e.timezone,
      })
      .onConflict((oc) => oc.column('id').doNothing())
      .returning('id')
      .executeTakeFirst();

    await tx
      .insertInto('sections')
      .values(e.sections.map((code) => ({ event_id: e.id, code })))
      .onConflict((oc) => oc.columns(['event_id', 'code']).doNothing())
      .execute();

    const seats = await sql<{ id: number }>`
      insert into seats (event_id, section, row_no, seat_no)
      select ${e.id}::uuid, s.code, r, n
      from sections s
      cross join generate_series(1, ${e.rowsPerSection}::int) as r
      cross join generate_series(1, ${e.seatsPerRow}::int) as n
      where s.event_id = ${e.id}::uuid
      on conflict (event_id, section, row_no, seat_no) do nothing
      returning id
    `.execute(tx);

    return { eventCreated: created !== undefined, seatsCreated: seats.rows.length };
  });
}
