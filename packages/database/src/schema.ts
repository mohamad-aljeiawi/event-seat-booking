import type { ColumnType, Generated, Kysely } from 'kysely';

import type { HoldStatus, SeatAvailability, WaitlistStatus } from './enums.ts';

/** Written by the database (a default or a generated column), never by the application. */
type ReadOnly<T> = ColumnType<T, never, never>;
type Timestamp = ColumnType<Date, Date | string, Date | string>;

export interface EventsTable {
  id: Generated<string>;
  name: string;
  starts_at: Timestamp;
  timezone: string;
  created_at: Generated<Date>;
}

export interface SectionsTable {
  event_id: string;
  code: string;
}

export interface SeatsTable {
  id: Generated<number>;
  event_id: string;
  section: string;
  row_no: number;
  seat_no: number;
  label: ReadOnly<string>;
}

export interface WaitlistEntriesTable {
  id: Generated<string>;
  queue_no: ReadOnly<number>;
  event_id: string;
  user_id: string;
  section: string;
  seat_count: number;
  status: Generated<WaitlistStatus>;
  joined_at: Generated<Date>;
}

export interface HoldsTable {
  id: Generated<string>;
  event_id: string;
  user_id: string;
  status: Generated<HoldStatus>;
  created_at: Generated<Date>;
  expires_at: Timestamp;
  ended_at: Timestamp | null;
  waitlist_entry_id: string | null;
  /**
   * The seat ids (`B-4-7`) the hold was created with, written in its INSERT and never changed.
   * A record for support only: who has a seat now is `hold_seats`, never this.
   */
  seat_ids: ColumnType<string[], string[], never>;
}

export interface HoldSeatsTable {
  seat_id: number;
  hold_id: string;
}

export interface BookingsTable {
  id: Generated<string>;
  hold_id: string;
  hold_status: Generated<Extract<HoldStatus, 'CONFIRMED'>>;
  created_at: Generated<Date>;
}

export interface BookingSeatsView {
  booking_id: ReadOnly<string>;
  seat_id: ReadOnly<number>;
}

/** Every seat with its availability by the database clock (migration `…_seat_states.sql`). */
export interface SeatStatesView {
  seat_id: ReadOnly<number>;
  event_id: ReadOnly<string>;
  section: ReadOnly<string>;
  row_no: ReadOnly<number>;
  seat_no: ReadOnly<number>;
  label: ReadOnly<string>;
  /** The hold in `hold_seats` for this seat, live or ended; null when none. */
  hold_id: ReadOnly<string | null>;
  holder_id: ReadOnly<string | null>;
  availability: ReadOnly<SeatAvailability>;
}

export interface IdempotencyRecordsTable {
  user_id: string;
  key: string;
  request_hash: string;
  response_status: number | null;
  response_body: unknown;
  created_at: Generated<Date>;
}

export interface Database {
  events: EventsTable;
  sections: SectionsTable;
  seats: SeatsTable;
  waitlist_entries: WaitlistEntriesTable;
  holds: HoldsTable;
  hold_seats: HoldSeatsTable;
  bookings: BookingsTable;
  booking_seats: BookingSeatsView;
  seat_states: SeatStatesView;
  idempotency_records: IdempotencyRecordsTable;
}

export type Db = Kysely<Database>;
