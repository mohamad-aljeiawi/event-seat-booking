import type { Db } from '@app/database';
import { sql } from 'kysely';

import { seedHold } from './holds.ts';

/**
 * Books every seat of the section except `free`, with confirmed holds of up to 6 seats, so a test
 * controls exactly which seats are free: a section with a queue is a full one (ASSUMPTIONS 2.3).
 */
export async function bookSectionExcept(
  db: Db,
  eventId: string,
  section: string,
  free: readonly string[],
): Promise<void> {
  const { rows } = await sql<{ label: string }>`
    select label from seats
    where event_id = ${eventId}::uuid and section = ${section} and not (label = any(${free}))
    order by row_no, seat_no`.execute(db);
  const labels = rows.map((r) => r.label);
  for (let i = 0; i < labels.length; i += 6) {
    await seedHold(db, {
      eventId,
      userId: `booked-${section}-${i / 6}`,
      seatIds: labels.slice(i, i + 6),
      status: 'CONFIRMED',
    });
  }
}

export interface EntryOutcome {
  user: string;
  status: string;
  /** Place among the section's waiting entries, from 1; null once it no longer waits. */
  position: number | null;
  /** The offer's seats (its hold's record), or null when it has none. */
  offered: string[] | null;
  /** The offer hold's status, or null. */
  offerStatus: string | null;
}

/** Every waitlist entry of the event in join order, with its offer. */
export async function entryOutcomes(db: Db, eventId: string): Promise<EntryOutcome[]> {
  const { rows } = await sql<EntryOutcome>`
    select w.user_id as "user", w.status::text as status,
      case when w.status = 'WAITING' then
        (rank() over (partition by w.section, w.status = 'WAITING' order by w.queue_no))::integer
      end as position,
      h.seat_ids as offered, h.status::text as "offerStatus"
    from waitlist_entries w
    left join holds h on h.waitlist_entry_id = w.id
    where w.event_id = ${eventId}::uuid
    order by w.queue_no`.execute(db);
  return rows;
}

/**
 * R7, checked in the database: seats offered to more than one entry, and entries with more than
 * one offer. Both empty when the rule holds.
 */
export async function r7Violations(db: Db): Promise<{ seats: string[]; entries: string[] }> {
  const seats = await sql<{ seat: string }>`
    select seat from holds h, unnest(h.seat_ids) seat
    where h.waitlist_entry_id is not null
    group by seat having count(*) > 1`.execute(db);
  const entries = await sql<{ id: string }>`
    select waitlist_entry_id as id from holds
    where waitlist_entry_id is not null
    group by waitlist_entry_id having count(*) > 1`.execute(db);
  return { seats: seats.rows.map((r) => r.seat), entries: entries.rows.map((r) => r.id) };
}

/** Who has each seat now (hold_seats) and every hold's status: the state a crash must not change. */
export async function settlementSnapshot(db: Db): Promise<unknown> {
  const holds = await sql`
    select user_id, status::text, waitlist_entry_id, seat_ids from holds
    order by user_id, created_at`.execute(db);
  const claims = await sql`
    select s.label, h.user_id from hold_seats hs
    join seats s on s.id = hs.seat_id join holds h on h.id = hs.hold_id
    order by s.label`.execute(db);
  const entries = await sql`
    select user_id, status::text from waitlist_entries order by queue_no`.execute(db);
  return { holds: holds.rows, claims: claims.rows, entries: entries.rows };
}

/** The seat ids of a section from `B-4-3` to `B-4-7`, both included, in one row. */
export function seatRange(first: string, last: string): string[] {
  const [section, row, from] = first.split('-');
  const to = Number(last.split('-')[2]);
  return Array.from(
    { length: to - Number(from) + 1 },
    (_, i) => `${section}-${row}-${Number(from) + i}`,
  );
}
