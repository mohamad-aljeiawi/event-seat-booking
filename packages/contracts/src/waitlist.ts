import { z } from 'zod';

import { sectionSchema } from './events.ts';

export const MAX_WAITLIST_COUNT = 6;

/** `POST /events/:eventId/waitlist` body. */
export const joinWaitlistRequestSchema = z.object({
  section: sectionSchema,
  count: z.number().int().min(1).max(MAX_WAITLIST_COUNT),
});

export type JoinWaitlistRequest = z.infer<typeof joinWaitlistRequestSchema>;

export const waitlistStatusSchema = z.enum(['waiting', 'offered', 'cancelled']);

export type WaitlistStatus = z.infer<typeof waitlistStatusSchema>;

/**
 * A waitlist entry. `position` is its place among the section's waiting entries, from 1; null
 * once the entry no longer waits.
 */
export const waitlistEntrySchema = z.object({
  entryId: z.uuid(),
  section: sectionSchema,
  count: z.number().int(),
  status: waitlistStatusSchema,
  position: z.number().int().positive().nullable(),
});

export type WaitlistEntry = z.infer<typeof waitlistEntrySchema>;
