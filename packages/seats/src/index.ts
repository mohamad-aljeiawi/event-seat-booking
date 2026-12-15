import type { SeatState } from '@app/booking';
import { AppError, type Seat } from '@app/contracts';
import { toApi, type Db, type SeatAvailability } from '@app/database';

import {
  deleteClaims,
  deleteEndedClaims,
  endLive,
  expireDue,
  insertClaims,
  insertHold,
  lockHolds,
  lockRowsOf,
  lockSections,
  lockUserKey,
  selectClaimedSections,
  selectEventStates,
  selectHold,
  selectSectionStates,
  selectStaleActiveHold,
  selectStates,
  selectStatesByLabel,
  type SeatStateRow,
} from './data.ts';

/**
 * One seat as `seat_states` defines it now, by the database clock. `free` is what the gap rule
 * reads (`SeatState` in `@app/booking`).
 */
export interface SeatRecord extends SeatState {
  seatId: string;
  availability: SeatAvailability;
  /** The hold in `hold_seats` for this seat, live or ended; null when none. */
  holdId: string | null;
  holderId: string | null;
  /** The internal seat key, for the claim rows. */
  key: number;
}

/** `GET /events/:eventId/seats`: every seat of the event as one viewer sees it. */
export async function seatMap(db: Db, eventId: string, viewerId: string): Promise<Seat[]> {
  return (await selectEventStates(db, eventId)).map((r) => ({
    seatId: r.label,
    section: r.section,
    row: r.row_no,
    number: r.seat_no,
    status: toApi.seatStatus(r.availability, r.holder_id, viewerId),
  }));
}

/** These seats of the event, unlocked (`B-4-7`; an id the event does not have is skipped). */
export async function readSeats(
  db: Db,
  eventId: string,
  seatIds: readonly string[],
): Promise<SeatRecord[]> {
  return (await selectStatesByLabel(db, eventId, seatIds)).map(toRecord);
}

/** Every seat of one section, unlocked: for an offer's search and counts. */
export async function readSection(db: Db, eventId: string, section: string): Promise<SeatRecord[]> {
  return (await selectSectionStates(db, eventId, section)).map(toRecord);
}

/**
 * The per-user lock: the first lock of every transaction that checks or changes a user's holds
 * or waitlist entries (create, confirm and cancel a hold; join and leave the waitlist), before
 * `lockSeats`. Two such requests from one user then run one after the other, so a check of the
 * user's state (ASSUMPTIONS 2.4: no hold while waiting, no joining while holding) still holds when
 * the change commits. Released when the transaction ends. Per user, across events: confirm,
 * cancel and leave know the user before they know the event.
 */
export async function lockUser(tx: Db, userId: string): Promise<void> {
  await lockUserKey(tx, userId);
}

export type LockScope =
  /** Every seat in the rows of these seat ids: what a hold needs for the gap rule. */
  | { rowsOf: readonly string[] }
  /** Every seat of these sections: what an offer needs to choose seats. */
  | { sections: readonly string[] };

/**
 * Locks seats, the first level of the lock order (seats, then holds, then waitlist entries), and
 * returns their state read after the lock. Call it once per transaction, before anything else
 * that takes or releases seats: locks taken in two steps can deadlock.
 */
export async function lockSeats(tx: Db, eventId: string, scope: LockScope): Promise<SeatRecord[]> {
  const ids =
    'rowsOf' in scope
      ? await lockRowsOf(tx, eventId, scope.rowsOf)
      : await lockSections(tx, eventId, scope.sections);
  return (await selectStates(tx, ids)).map(toRecord);
}

/**
 * Locks every seat of the sections where a hold still has seats, for the worker that settles it.
 * Empty when the hold has none left.
 */
export async function lockSeatsOfHold(tx: Db, holdId: string): Promise<SeatRecord[]> {
  const claimed = await selectClaimedSections(tx, holdId);
  const [first] = claimed;
  if (first === undefined) return [];
  return lockSeats(tx, first.event_id, { sections: claimed.map((c) => c.section) });
}

export interface OpenHold {
  eventId: string;
  userId: string;
  /** Seats from `lockSeats` in this transaction. Each must be FREE. */
  seats: readonly SeatRecord[];
  /** Set when the hold is a waitlist offer. */
  waitlistEntryId?: string;
}

export interface OpenedHold {
  holdId: string;
  seatIds: string[];
  expiresAt: Date;
}

/**
 * Creates an ACTIVE hold on free seats, expiring HOLD_TTL_MINUTES later by the database clock.
 * The one way a hold begins, for a user's hold and a worker's offer alike.
 *
 * A FREE seat may still be claimed by a hold that has ended (expired by the clock, or cancelled,
 * in a section with no queue). Such a claim is taken over here: the old hold is locked, marked
 * EXPIRED if the clock has passed it, and only then loses the claim. The user's own hold that
 * the clock has passed is expired too, so R2's index does not count it.
 *
 * Throws SEAT_UNAVAILABLE (with `unavailable`) or ACTIVE_HOLD_EXISTS; the transaction then rolls
 * back.
 */
export async function openHold(tx: Db, hold: OpenHold): Promise<OpenedHold> {
  const notFree = hold.seats.filter((s) => s.availability !== 'FREE');
  if (notFree.length > 0) throw unavailable(notFree);

  const stale = unique(hold.seats.flatMap((s) => (s.holdId === null ? [] : [s.holdId])));
  const ownStale = await selectStaleActiveHold(tx, hold.eventId, hold.userId);
  const locked = await lockHolds(
    tx,
    unique([...stale, ...(ownStale === undefined ? [] : [ownStale])]),
  );
  // A confirm that began before the expiry may have committed after this transaction read the
  // seats: such a hold is CONFIRMED now, and its seats are booked.
  const kept = new Set(
    locked
      .filter((h) => stale.includes(h.id))
      .filter((h) => h.status === 'CONFIRMED' || (h.status === 'ACTIVE' && !h.past_expiry))
      .map((h) => h.id),
  );
  if (kept.size > 0)
    throw unavailable(hold.seats.filter((s) => s.holdId !== null && kept.has(s.holdId)));

  await expireDue(
    tx,
    locked.filter((h) => h.status === 'ACTIVE').map((h) => h.id),
  );
  await deleteClaims(
    tx,
    hold.seats.map((s) => s.key),
    stale,
  );

  const seatIds = hold.seats.map((s) => s.seatId);
  let created: { id: string; expires_at: Date };
  try {
    created = await insertHold(tx, {
      eventId: hold.eventId,
      userId: hold.userId,
      seatLabels: seatIds,
      waitlistEntryId: hold.waitlistEntryId ?? null,
    });
  } catch (error) {
    if (isUniqueViolation(error, 'holds_one_active_per_user'))
      throw new AppError('ACTIVE_HOLD_EXISTS');
    throw error;
  }

  const claimed = new Set(
    await insertClaims(
      tx,
      created.id,
      hold.seats.map((s) => s.key),
    ),
  );
  const lost = hold.seats.filter((s) => !claimed.has(s.key));
  if (lost.length > 0) throw unavailable(lost);

  return { holdId: created.id, seatIds, expiresAt: created.expires_at };
}

export type HoldOutcome = 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';

export type EndHoldResult =
  | { ok: true }
  | {
      ok: false;
      /**
       * NOT_FOUND: no such hold (or another user's, when `userId` is given). NOT_ACTIVE: it has
       * already left ACTIVE. EXPIRED: still ACTIVE but the clock has passed it (confirm, cancel).
       * NOT_DUE: the clock has not reached its expiry yet (expire).
       */
      reason: 'NOT_FOUND' | 'NOT_ACTIVE' | 'EXPIRED' | 'NOT_DUE';
    };

/**
 * The one way a hold leaves ACTIVE, exactly once (R5), decided by the database clock in a
 * conditional update: CONFIRMED and CANCELLED only before `expiresAt`, EXPIRED only from then.
 * Two transactions racing on one hold queue on its row, and the second finds it no longer ACTIVE.
 * `userId` limits a confirm or a cancel to the holder: another user's hold is NOT_FOUND.
 *
 * It writes only the hold. A confirm then inserts the booking; a cancel or an expiry leaves the
 * seats to `seat_states` (free at once, or held back for the queue) and to the worker.
 */
export async function endHold(
  tx: Db,
  target: { holdId: string; userId?: string },
  outcome: HoldOutcome,
): Promise<EndHoldResult> {
  if (!UUID.test(target.holdId)) return { ok: false, reason: 'NOT_FOUND' };
  const done =
    outcome === 'EXPIRED'
      ? (await expireDue(tx, [target.holdId])).length === 1
      : await endLive(tx, target.holdId, outcome, target.userId);
  if (done) return { ok: true };

  const hold = await selectHold(tx, target.holdId);
  if (
    hold === undefined ||
    (outcome !== 'EXPIRED' && target.userId !== undefined && hold.user_id !== target.userId)
  )
    return { ok: false, reason: 'NOT_FOUND' };
  if (hold.status !== 'ACTIVE') return { ok: false, reason: 'NOT_ACTIVE' };
  return { ok: false, reason: hold.past_expiry ? 'EXPIRED' : 'NOT_DUE' };
}

/**
 * Releases what an ended (EXPIRED or CANCELLED) hold still has in `hold_seats`, returning the
 * seat ids. Lock them first (`lockSeatsOfHold`). Writes nothing else: `holds.seat_ids` keeps the
 * record. A hold that is ACTIVE, even past its expiry, or CONFIRMED releases nothing.
 */
export function releaseSeats(tx: Db, holdId: string): Promise<string[]> {
  return deleteEndedClaims(tx, holdId);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRecord(r: SeatStateRow): SeatRecord {
  return {
    seatId: r.label,
    section: r.section,
    row: r.row_no,
    number: r.seat_no,
    free: r.availability === 'FREE',
    availability: r.availability,
    holdId: r.hold_id,
    holderId: r.holder_id,
    key: r.seat_id,
  };
}

function unavailable(seats: readonly SeatRecord[]): AppError {
  return new AppError('SEAT_UNAVAILABLE', { unavailable: seats.map((s) => s.seatId) });
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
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
