import type { Db } from '@app/database';
import { sql } from 'kysely';

export interface EventRow {
  id: string;
  name: string;
  starts_at: Date;
  timezone: string;
  sections: string[];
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
