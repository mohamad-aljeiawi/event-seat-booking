import { chooseOfferSeats, parseSeatId } from '@app/booking';
import { publishChanges } from '@app/changes';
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
import type { Redis } from 'ioredis';

import {
  markOffered,
  selectActiveHolds,
  selectHoldState,
  selectWaiting,
  type WaitingEntry,
} from './data.ts';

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

/** A settlement, and the hold it settled when it was not confirmed: whose and which event's. */
interface Settled {
  settlement: Settlement;
  hold?: { eventId: string; userId: string };
}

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
  return (await settle(db, holdId, options)).settlement;
}

async function settle(db: Db, holdId: string, options: SettleOptions): Promise<Settled> {
  // Unlocked, to spare a confirmed hold's expiry job the section's locks. CONFIRMED is final, and
  // anything else is decided again below under the locks.
  const hold = await selectHoldState(db, holdId);
  if (hold === undefined || hold.status === 'CONFIRMED') return { settlement: NOTHING };
  if (hold.status === 'ACTIVE' && !hold.past_expiry) return { settlement: { status: 'not-due' } };

  const eventId = hold.event_id;
  const settlement = await releaseAndOffer(db, eventId, holdId, options.afterWrite ?? (() => {}));
  return { settlement, hold: { eventId, userId: hold.user_id } };
}

async function releaseAndOffer(
  db: Db,
  eventId: string,
  holdId: string,
  wrote: (write: SettleWrite) => void | Promise<void>,
): Promise<Settlement> {
  return db.transaction().execute(async (tx): Promise<Settlement> => {
    const locked = await lockSeatsOfHold(tx, holdId);
    if (locked.length === 0) return NOTHING;

    const queues = new Map<string, WaitingEntry[]>();
    for (const section of unique(locked.map((s) => s.section)).sort()) {
      queues.set(section, await selectWaiting(tx, eventId, section));
    }
    const active = await selectActiveHolds(
      tx,
      eventId,
      unique([...queues.values()].flat().map((e) => e.user_id)),
    );

    // Holds come next in the lock order, by id: this one, and every waiting user's own hold the
    // clock has passed, which an offer's openHold would otherwise lock after an entry.
    const toExpire = unique([holdId, ...active.filter((h) => h.past_expiry).map((h) => h.id)]);
    for (const id of toExpire.sort()) {
      const ended = await endHold(tx, { holdId: id }, 'EXPIRED');
      if (ended.ok) await wrote('expire');
      else if (id === holdId && ended.reason === 'NOT_DUE') return { status: 'not-due' };
    }

    const released = await releaseSeats(tx, holdId);
    if (released.length === 0) return NOTHING;
    await wrote('release');

    // ASSUMPTIONS 2.4 keeps a waiting user from holding seats; should one still have a live hold,
    // an offer would break R2, so the entry waits.
    const holding = new Set(active.filter((h) => !h.past_expiry).map((h) => h.user_id));
    const offers: Offer[] = [];
    for (const section of sectionsOf(released)) {
      const entries = (queues.get(section) ?? []).filter((e) => !holding.has(e.user_id));
      offers.push(...(await offerSection(tx, eventId, section, entries, wrote)));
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
  entries: readonly WaitingEntry[],
  wrote: (write: SettleWrite) => void | Promise<void>,
): Promise<Offer[]> {
  if (entries.length === 0) return [];
  let seats: SeatRecord[] = await readSection(tx, eventId, section);
  const offers: Offer[] = [];
  for (const entry of entries) {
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

export interface SettleJobDeps {
  db: Db;
  queue: SettlementQueue;
  redis: Redis;
  /** A change not announced to the live streams after the commit (docs/decisions/live-updates.md). */
  onPublishError(error: unknown): void;
}

/**
 * A `settle-hold` job: settles the hold, announces what changed to the live streams, then hands
 * each new offer its own expiry job. If that hand-off is lost, the sweep finds the offer once it
 * has expired.
 */
export async function runSettleJob(deps: SettleJobDeps, holdId: string): Promise<Settlement> {
  const { settlement, hold } = await settle(deps.db, holdId, {});
  if (settlement.status !== 'done') return settlement;
  if (hold !== undefined)
    await publishChanges(deps.redis, changesOf(hold, settlement)).catch((error: unknown) =>
      deps.onPublishError(error),
    );
  for (const offer of settlement.offers) await enqueueExpiry(deps.queue, deps.db, offer.holdId);
  return settlement;
}

/**
 * The released seats and the offered ones (an offer may also take seats that were free before),
 * the hold's owner and each offered user (their own state changed), and the sections whose queue
 * moved. The owner hears of it even when nothing was released: their hold has ended.
 */
function changesOf(
  hold: { eventId: string; userId: string },
  settlement: Extract<Settlement, { status: 'done' }>,
) {
  const offered = settlement.offers.flatMap((o) => o.seatIds);
  return {
    eventId: hold.eventId,
    seatIds: [...settlement.released, ...offered],
    userIds: [hold.userId, ...settlement.offers.map((o) => o.userId)],
    sections: sectionsOf(offered),
  };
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
  return unique(seatIds.map((id) => parseSeatId(id)?.section ?? '')).sort();
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
