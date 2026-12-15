import type { Db } from '@app/database';
import { sql } from 'kysely';

export interface LiveHoldRow {
  id: string;
  seat_ids: string[];
  expires_at: Date;
  from_waitlist: boolean;
}

export interface BookingRow {
  id: string;
  seat_ids: string[];
  created_at: Date;
}

/**
 * The user's hold that is ACTIVE and that the clock has not passed (one past its expiry has
 * ended, R4), with the seats it has in `hold_seats`.
 */
export async function selectLiveHold(db: Db, userId: string): Promise<LiveHoldRow | undefined> {
  const { rows } = await sql<LiveHoldRow>`
    select h.id, h.expires_at, h.waitlist_entry_id is not null as from_waitlist,
      array(
        select s.label from hold_seats hs join seats s on s.id = hs.seat_id
        where hs.hold_id = h.id
        order by s.section, s.row_no, s.seat_no
      ) as seat_ids
    from holds h
    where h.user_id = ${userId} and h.status = 'ACTIVE' and h.expires_at > now()
    order by h.created_at desc
    limit 1`.execute(db);
  return rows[0];
}

/** The user's bookings, oldest first, each with its seats from `booking_seats`. */
export async function selectBookings(db: Db, userId: string): Promise<BookingRow[]> {
  const { rows } = await sql<BookingRow>`
    select b.id, b.created_at,
      array(
        select s.label from booking_seats bs join seats s on s.id = bs.seat_id
        where bs.booking_id = b.id
        order by s.section, s.row_no, s.seat_no
      ) as seat_ids
    from bookings b
    join holds h on h.id = b.hold_id
    where h.user_id = ${userId}
    order by b.created_at, b.id`.execute(db);
  return rows;
}
