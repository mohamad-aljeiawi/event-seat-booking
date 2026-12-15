/** R4: a hold expires exactly this long after it is created, by the database clock. */
export const HOLD_TTL_MINUTES = 10;

export const HOLD_STATUSES = ['active', 'confirmed', 'expired', 'cancelled'] as const;
export type HoldStatus = (typeof HOLD_STATUSES)[number];

export const WAITLIST_STATUSES = ['waiting', 'offered', 'cancelled'] as const;
