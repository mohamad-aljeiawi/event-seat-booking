import { chooseOfferSeats, parseSeatId } from '@app/booking';
import type { Db } from '@app/database';
import {
  endHold,
  lockSeatsOfHold,
  openHold,
  readSection,
  releaseSeats,
  type SeatRecord,
} from '@app/seats';
import {
  enqueueExpiry,
  enqueueSettle,
  holdsAwaitingSettlement,
  type SettlementQueue,
} from '@app/settlement';

import { markOffered, selectActiveHolds, selectHoldState, selectWaiting } from './data.ts';

/** The writes of a settlement, in the order they happen. */
export type SettleWrite = 'expire' | 'release' | 'open-offer' | 'mark-offered';

export interface SettleOptions {
  /**
   * Called inside the transaction after each write. Tests use it to make a worker fail part-way
   * (T3) or pause there; the worker never passes it, so nothing in normal running can.
   */
  afterWrite?: (write: SettleWrite) => void | Promise<void>;
}

export interface Offer {
  holdId: string;
  entryId: string;
  userId: string;
  seatIds: string[];
  expiresAt: Date;
}

export type Settlement =
  /** The database clock has not reached the hold's expiry: nothing changed. */
  | { status: 'not-due' }
  /** `released` is empty when there was nothing left to do: confirmed, or settled already. */
  | { status: 'done'; released: string[]; offers: Offer[] };

const NOTHING: Settlement = { status: 'done', released: [], offers: [] };

/**
 * Settles one hold in one transaction (docs/decisions/settlement-hand-off.md): marks it EXPIRED if
 * it is still ACTIVE and the database clock has passed it (R4), releases the seats it still has,
 * and in each section offers them down the waitlist in join order (R7, ASSUMPTIONS 2.6 to 2.8).
 * Seats no entry fits stay free: back on sale.
 *
 * Safe to run any number of times, by any number of workers at once (R10): the section's seat
 * locks queue two runs, and the second finds the hold ended and its seats gone, so it changes
 * nothing. A failure anywhere rolls the whole settlement back.
 */
export async function settleHold(
  db: Db,
  holdId: string,
  options: SettleOptions = {},
): Promise<Settlement> {
  // Unlocked, to spare a confirmed hold's expiry job the section's locks. CONFIRMED is final, and
  // anything else is decided again below under the locks.
  const hold = await selectHoldState(db, holdId);
  if (hold === undefined || hold.status === 'CONFIRMED') return NOTHING;
  if (hold.status === 'ACTIVE' && !hold.past_expiry) return { status: 'not-due' };

  const wrote = options.afterWrite ?? (() => {});
  return db.transaction().execute(async (tx) => {
    if ((await lockSeatsOfHold(tx, holdId)).length === 0) return NOTHING;

    const ended = await endHold(tx, { holdId }, 'EXPIRED');
    if (ended.ok) await wrote('expire');
    else if (ended.reason === 'NOT_DUE') return { status: 'not-due' };

    const released = await releaseSeats(tx, holdId);
    if (released.length === 0) return NOTHING;
    await wrote('release');

    const offers: Offer[] = [];
    for (const section of sectionsOf(released)) {
      offers.push(...(await offerSection(tx, hold.event_id, section, wrote)));
    }
    return { status: 'done', released, offers };
  });
}

/**
 * Offers the section's free seats to its waiting entries in join order. An entry that does not
 * fit the seats left is skipped and keeps its place; every entry that fits gets one offer.
 * Runs with the section's seats locked.
 */
async function offerSection(
  tx: Db,
  eventId: string,
  section: string,
  wrote: (write: SettleWrite) => void | Promise<void>,
): Promise<Offer[]> {
  const entries = await selectWaiting(tx, eventId, section);
  if (entries.length === 0) return [];

  // The lock order puts holds before waitlist entries. An offer's openHold would expire its
  // user's own hold the clock has passed, locking a hold after the entries offered before it;
  // expiring those holds first keeps the order.
  const active = await selectActiveHolds(
    tx,
    eventId,
    entries.map((e) => e.user_id),
  );
  for (const h of active.filter((h) => h.past_expiry)) {
    await endHold(tx, { holdId: h.id }, 'EXPIRED');
  }
  // ASSUMPTIONS 2.4 keeps a waiting user from holding seats; should one still have a live hold,
  // an offer would break R2, so the entry waits.
  const holding = new Set(active.filter((h) => !h.past_expiry).map((h) => h.user_id));

  let seats: SeatRecord[] = await readSection(tx, eventId, section);
  const offers: Offer[] = [];
  for (const entry of entries) {
    if (holding.has(entry.user_id)) continue;
    const chosen = chooseOfferSeats(seats, entry.seat_count);
    if (chosen === undefined) continue;

    const opened = await openHold(tx, {
      eventId,
      userId: entry.user_id,
      seats: chosen,
      waitlistEntryId: entry.id,
    });
    await wrote('open-offer');
    // The user left the queue after it was read: undo the offer by rolling everything back; the
    // retry no longer sees the entry.
    if (!(await markOffered(tx, entry.id)))
      throw new Error(`waitlist entry ${entry.id} left the queue while it was being offered`);
    await wrote('mark-offered');

    offers.push({
      holdId: opened.holdId,
      entryId: entry.id,
      userId: entry.user_id,
      seatIds: opened.seatIds,
      expiresAt: opened.expiresAt,
    });
    const taken = new Set(chosen.map((s) => s.key));
    seats = seats.map((s): SeatRecord =>
      taken.has(s.key) ? { ...s, free: false, availability: 'HELD', holdId: opened.holdId } : s,
    );
  }
  return offers;
}

/**
 * A `settle-hold` job: settles the hold, then hands each new offer its own expiry job. If that
 * hand-off is lost, the sweep finds the offer once it has expired.
 */
export async function runSettleJob(
  db: Db,
  queue: SettlementQueue,
  holdId: string,
): Promise<Settlement> {
  const settlement = await settleHold(db, holdId);
  if (settlement.status === 'done') {
    for (const offer of settlement.offers) await enqueueExpiry(queue, db, offer.holdId);
  }
  return settlement;
}

/**
 * The recovery path: a `recover-` job for every hold that ended a while ago and still has seats,
 * whatever lost its own job. Returns the holds found.
 */
export async function sweepEndedHolds(db: Db, queue: SettlementQueue): Promise<string[]> {
  const holdIds = await holdsAwaitingSettlement(db);
  for (const holdId of holdIds) await enqueueSettle(queue, 'recover', holdId);
  return holdIds;
}

function sectionsOf(seatIds: readonly string[]): string[] {
  return [...new Set(seatIds.map((id) => parseSeatId(id)?.section ?? ''))].sort();
}
