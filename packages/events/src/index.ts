import { eventSchema, type Event } from '@app/contracts';
import type { Db } from '@app/database';

import { selectEvents, type EventRow } from './data.ts';

export async function listEvents(db: Db): Promise<Event[]> {
  return (await selectEvents(db)).map(toEvent);
}

export async function findEvent(db: Db, eventId: string): Promise<Event | undefined> {
  if (!eventSchema.shape.id.safeParse(eventId).success) return undefined;
  const [row] = await selectEvents(db, eventId);
  return row === undefined ? undefined : toEvent(row);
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
