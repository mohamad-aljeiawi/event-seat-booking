import type { Db } from '@app/database';
import { sql } from 'kysely';

export interface EventRow {
  id: string;
  name: string;
  starts_at: Date;
  timezone: string;
  sections: string[];
}

export interface SeatRow {
  label: string;
  section: string;
  row_no: number;
  seat_no: number;
  hold_status: 'active' | 'confirmed' | 'expired' | 'cancelled' | null;
  hold_user_id: string | null;
  past_expiry: boolean | null;
  section_has_queue: boolean;
}

export function selectEvents(db: Db, eventId?: string): Promise<EventRow[]> {
  let query = db
    .selectFrom('events as e')
    .select((eb) => [
      'e.id',
      'e.name',
      'e.starts_at',
      'e.timezone',
      sql<string[]>`coalesce(${eb
        .selectFrom('sections as s')
        .whereRef('s.event_id', '=', 'e.id')
        .select(sql<string[]>`array_agg(s.code order by s.code)`.as('codes'))}, '{}')`.as(
        'sections',
      ),
    ])
    .orderBy('e.starts_at');
  if (eventId !== undefined) query = query.where('e.id', '=', eventId);
  return query.execute();
}

/** Every seat of the event with the hold that has it, if any. Expiry by the database clock. */
export function selectSeats(db: Db, eventId: string): Promise<SeatRow[]> {
  return db
    .with('queued', (qb) =>
      qb
        .selectFrom('waitlist_entries')
        .where('event_id', '=', eventId)
        .where('status', '=', 'waiting')
        .select('section')
        .distinct(),
    )
    .selectFrom('seats as s')
    .leftJoin('hold_seats as hs', 'hs.seat_id', 's.id')
    .leftJoin('holds as h', 'h.id', 'hs.hold_id')
    .where('s.event_id', '=', eventId)
    .select([
      's.label',
      's.section',
      's.row_no',
      's.seat_no',
      'h.status as hold_status',
      'h.user_id as hold_user_id',
      sql<boolean | null>`h.expires_at <= now()`.as('past_expiry'),
      sql<boolean>`s.section in (select section from queued)`.as('section_has_queue'),
    ])
    .orderBy('s.section')
    .orderBy('s.row_no')
    .orderBy('s.seat_no')
    .execute();
}
