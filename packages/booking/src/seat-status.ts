import type { SeatStatus } from '@app/contracts';

/** The hold that has a seat right now, as facts read from the database. */
export interface SeatClaim {
  /** The hold is confirmed: the seat is booked. */
  booked: boolean;
  /** The hold is active and the database clock has not passed its expiry time. */
  live: boolean;
  holdUserId: string;
}

/**
 * How one viewer sees one seat; never stored, always derived when read. A seat with no claim is
 * free. A seat of a hold that is neither booked nor live (expired by the clock, or ended and not
 * yet handled by a worker) is held back from sale while its section has a queue, and free
 * otherwise (ASSUMPTIONS 2.5).
 */
export function seatStatusFor(
  claim: SeatClaim | null,
  viewerId: string,
  sectionHasWaitingEntries: boolean,
): SeatStatus {
  if (claim === null) return 'free';
  if (claim.booked) return 'booked';
  if (claim.live) return claim.holdUserId === viewerId ? 'mine' : 'held';
  return sectionHasWaitingEntries ? 'held' : 'free';
}
