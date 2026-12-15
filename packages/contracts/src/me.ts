import { z } from 'zod';

import { seatIdSchema } from './events.ts';
import { waitlistEntrySchema } from './waitlist.ts';

export const activeHoldSchema = z.object({
  holdId: z.uuid(),
  seatIds: z.array(seatIdSchema),
  expiresAt: z.iso.datetime(),
  /** True when the hold is a waitlist offer. */
  fromWaitlist: z.boolean(),
});

export const bookingSchema = z.object({
  bookingId: z.uuid(),
  seatIds: z.array(seatIdSchema),
  bookedAt: z.iso.datetime(),
});

/** `GET /me`. */
export const meResponseSchema = z.object({
  activeHold: activeHoldSchema.nullable(),
  bookings: z.array(bookingSchema),
  waitlist: z.array(waitlistEntrySchema),
});

export type MeResponse = z.infer<typeof meResponseSchema>;
