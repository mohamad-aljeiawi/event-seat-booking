import type { Db } from '@app/database';
import { sql } from 'kysely';

export interface DoubleBooking {
  seatId: string;
  /** Live claims on the seat: confirmed holds, and active holds the clock has not passed. */
  claims: number;
  /** How many of those claims are bookings. */
  bookings: number;
}

/**
 * Every seat of the event that more than one live claim has: two bookings, or a booking and an
 * active hold, or two active holds. hold_seats' primary key makes this impossible, so this is an
 * independent second check, read from the rows rather than trusted from the schema; the
 * double-bookings test runs it on copies of the tables without the key to show it catches one.
 */
export async function findDoubleBookings(db: Db, eventId: string): Promise<DoubleBooking[]> {
  const { rows } = await sql<DoubleBooking>`
    select s.label as "seatId", count(*)::int as claims, count(b.id)::int as bookings
    from hold_seats hs
    join holds h on h.id = hs.hold_id
    join seats s on s.id = hs.seat_id
    left join bookings b on b.hold_id = h.id
    where s.event_id = ${eventId}::uuid
      and (h.status = 'CONFIRMED' or (h.status = 'ACTIVE' and h.expires_at > now()))
    group by s.label
    having count(*) > 1
    order by s.label`.execute(db);
  return rows;
}
