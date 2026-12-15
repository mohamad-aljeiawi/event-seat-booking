import { z } from 'zod';

import { seatIdSchema } from './events.ts';

export const MAX_SEATS_PER_HOLD = 6;

/** A hold's status on the wire. */
export const holdStatusSchema = z.enum(['active', 'confirmed', 'expired', 'cancelled']);

export type HoldStatus = z.infer<typeof holdStatusSchema>;

/** `POST /events/:eventId/holds` body. Duplicates are refused as INVALID_REQUEST. */
export const createHoldRequestSchema = z.object({
  seatIds: z
    .array(seatIdSchema)
    .min(1)
    .max(MAX_SEATS_PER_HOLD)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate seat ids' }),
});

export type CreateHoldRequest = z.infer<typeof createHoldRequestSchema>;

/** `POST /events/:eventId/holds` → 201. */
export const createHoldResponseSchema = z.object({
  holdId: z.uuid(),
  seatIds: z.array(seatIdSchema),
  status: z.literal('active'),
  expiresAt: z.iso.datetime(),
});

export type CreateHoldResponse = z.infer<typeof createHoldResponseSchema>;

/** `POST /holds/:holdId/confirm` → 200. */
export const confirmHoldResponseSchema = z.object({
  bookingId: z.uuid(),
  seatIds: z.array(seatIdSchema),
});

export type ConfirmHoldResponse = z.infer<typeof confirmHoldResponseSchema>;
