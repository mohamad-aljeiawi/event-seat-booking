import type { SeatStatus } from '@app/contracts';

import type { HoldStatus } from './rules.ts';

/** The hold that has a seat right now, as read from the database. */
export interface SeatClaim {
  holdStatus: HoldStatus;
  holdUserId: string;
  /** The database clock has passed the hold's expiry time. */
  pastExpiry: boolean;
}

/**
 * How one viewer sees one seat. A seat with no claim is free. A seat of a hold that is no longer
 * live (expired by the clock, or ended and not yet handled by a worker) is held back from sale
 * while its section has a queue, and free otherwise (ASSUMPTIONS 2.5).
 */
export function seatStatusFor(
  claim: SeatClaim | null,
  viewerId: string,
  sectionHasWaitingEntries: boolean,
): SeatStatus {
  if (claim === null) return 'free';
  if (claim.holdStatus === 'confirmed') return 'booked';
  const live = claim.holdStatus === 'active' && !claim.pastExpiry;
  if (live) return claim.holdUserId === viewerId ? 'mine' : 'held';
  return sectionHasWaitingEntries ? 'held' : 'free';
}
