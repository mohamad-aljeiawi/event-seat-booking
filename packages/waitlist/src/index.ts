import { AppError, type JoinWaitlistRequest, type WaitlistEntry } from '@app/contracts';
import { toApi, type Db } from '@app/database';
import { findEvent } from '@app/events';
import { lockUser, readSection } from '@app/seats';

import {
  cancelWaiting,
  hasLiveHold,
  hasWaitingEntry,
  insertEntry,
  selectEntry,
  selectUserEntries,
  type EntryRow,
} from './data.ts';

/**
 * `POST /events/:eventId/waitlist`: the user joins the back of a section's queue. Under the
 * per-user lock, so a second join (or a hold) by the same user waits and then sees this one.
 *
 * Throws EVENT_NOT_FOUND, INVALID_REQUEST (no such section), ALREADY_ON_WAITLIST (a waiting
 * entry anywhere in the event, ASSUMPTIONS 2.2), ACTIVE_HOLD_EXISTS (2.4) or SEATS_AVAILABLE
 * (the section has `count` FREE seats by `seat_states`, 2.3).
 */
export async function joinWaitlist(
  db: Db,
  target: { eventId: string; userId: string },
  request: JoinWaitlistRequest,
): Promise<WaitlistEntry> {
  const event = await findEvent(db, target.eventId);
  if (event === undefined) throw new AppError('EVENT_NOT_FOUND');
  if (!event.sections.includes(request.section))
    throw new AppError('INVALID_REQUEST', {}, `section ${request.section} does not exist`);

  const entryId = await db.transaction().execute(async (tx) => {
    await lockUser(tx, target.userId);
    if (await hasWaitingEntry(tx, event.id, target.userId))
      throw new AppError('ALREADY_ON_WAITLIST');
    if (await hasLiveHold(tx, event.id, target.userId)) throw new AppError('ACTIVE_HOLD_EXISTS');
    const free = (await readSection(tx, event.id, request.section)).filter((s) => s.free).length;
    if (free >= request.count) throw new AppError('SEATS_AVAILABLE');
    try {
      return await insertEntry(tx, { eventId: event.id, userId: target.userId, ...request });
    } catch (error) {
      // The lock above makes this unreachable for the API; the index is the last word anyway.
      if (isUniqueViolation(error, 'waitlist_entries_one_waiting_per_user'))
        throw new AppError('ALREADY_ON_WAITLIST');
      throw error;
    }
  });

  const entry = await selectEntry(db, entryId);
  if (entry === undefined) throw new Error(`waitlist entry ${entryId} vanished`);
  return toEntry(entry);
}

/**
 * `DELETE /waitlist/:entryId`: the user's own waiting entry becomes CANCELLED. Throws
 * WAITLIST_ENTRY_NOT_FOUND (unknown, or another user's) or WAITLIST_ENTRY_NOT_ACTIVE (already
 * offered or cancelled; an offer is a hold, cancelled as one), ASSUMPTIONS 2.10.
 */
export async function leaveWaitlist(
  db: Db,
  target: { entryId: string; userId: string },
): Promise<void> {
  if (!UUID.test(target.entryId)) throw new AppError('WAITLIST_ENTRY_NOT_FOUND');
  await db.transaction().execute(async (tx) => {
    await lockUser(tx, target.userId);
    if (await cancelWaiting(tx, target.entryId, target.userId)) return;
    const entry = await selectEntry(tx, target.entryId);
    if (entry === undefined || entry.user_id !== target.userId)
      throw new AppError('WAITLIST_ENTRY_NOT_FOUND');
    throw new AppError('WAITLIST_ENTRY_NOT_ACTIVE');
  });
}

/** Every waitlist entry of the user, in join order, with its live position (ASSUMPTIONS 2.9). */
export async function userWaitlist(db: Db, userId: string): Promise<WaitlistEntry[]> {
  return (await selectUserEntries(db, userId)).map(toEntry);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toEntry(row: EntryRow): WaitlistEntry {
  return {
    entryId: row.id,
    section: row.section,
    count: row.seat_count,
    status: toApi.waitlistStatus[row.status],
    position: row.position,
  };
}

function isUniqueViolation(error: unknown, constraint: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505' &&
    'constraint' in error &&
    error.constraint === constraint
  );
}
