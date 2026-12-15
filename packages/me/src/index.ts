import type { MeResponse } from '@app/contracts';
import type { Db } from '@app/database';
import { userWaitlist } from '@app/waitlist';

import { selectBookings, selectLiveHold } from './data.ts';

/** `GET /me`: the user's live hold (an offer included), bookings and waitlist entries. */
export async function me(db: Db, userId: string): Promise<MeResponse> {
  const [hold, bookings, waitlist] = await Promise.all([
    selectLiveHold(db, userId),
    selectBookings(db, userId),
    userWaitlist(db, userId),
  ]);
  return {
    activeHold:
      hold === undefined
        ? null
        : {
            holdId: hold.id,
            seatIds: hold.seat_ids,
            expiresAt: hold.expires_at.toISOString(),
            fromWaitlist: hold.from_waitlist,
          },
    bookings: bookings.map((b) => ({
      bookingId: b.id,
      seatIds: b.seat_ids,
      bookedAt: b.created_at.toISOString(),
    })),
    waitlist,
  };
}
