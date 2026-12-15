import { seatStatusFor } from '@app/booking';
import { eventSchema, type Event, type Seat } from '@app/contracts';
import type { Db } from '@app/database';

import { selectEvents, selectSeats, type EventRow } from './data.ts';

export async function listEvents(db: Db): Promise<Event[]> {
  return (await selectEvents(db)).map(toEvent);
}

export async function findEvent(db: Db, eventId: string): Promise<Event | undefined> {
  if (!eventSchema.shape.id.safeParse(eventId).success) return undefined;
  const [row] = await selectEvents(db, eventId);
  return row === undefined ? undefined : toEvent(row);
}

export async function seatMap(
  db: Db,
  eventId: string,
  viewerId: string,
): Promise<Seat[] | undefined> {
  if ((await findEvent(db, eventId)) === undefined) return undefined;
  const rows = await selectSeats(db, eventId);
  return rows.map((r) => ({
    seatId: r.label,
    section: r.section,
    row: r.row_no,
    number: r.seat_no,
    status: seatStatusFor(
      r.hold_status === null || r.hold_user_id === null
        ? null
        : {
            booked: r.hold_status === 'CONFIRMED',
            live: r.hold_status === 'ACTIVE' && r.past_expiry === false,
            holdUserId: r.hold_user_id,
          },
      viewerId,
      r.section_has_queue,
    ),
  }));
}

function toEvent(row: EventRow): Event {
  return {
    id: row.id,
    name: row.name,
    startsAt: row.starts_at.toISOString(),
    timezone: row.timezone,
    sections: row.sections,
  };
}
