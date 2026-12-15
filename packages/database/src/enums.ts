import type {
  HoldStatus as ApiHoldStatus,
  WaitlistStatus as ApiWaitlistStatus,
} from '@app/contracts';

/**
 * Every native PostgreSQL enum type the migrations create, value for value and in order. The
 * database is the source of truth: `pnpm enums` parses the migrations and fails if this differs.
 */
export const DB_ENUMS = {
  hold_status: ['ACTIVE', 'CONFIRMED', 'EXPIRED', 'CANCELLED'],
  waitlist_status: ['WAITING', 'OFFERED', 'CANCELLED'],
} as const;

export type HoldStatus = (typeof DB_ENUMS.hold_status)[number];
export type WaitlistStatus = (typeof DB_ENUMS.waitlist_status)[number];

/** The one place a database value becomes the API's lowercase value. */
export const toApi = {
  holdStatus: {
    ACTIVE: 'active',
    CONFIRMED: 'confirmed',
    EXPIRED: 'expired',
    CANCELLED: 'cancelled',
  } as const satisfies Record<HoldStatus, ApiHoldStatus>,
  waitlistStatus: {
    WAITING: 'waiting',
    OFFERED: 'offered',
    CANCELLED: 'cancelled',
  } as const satisfies Record<WaitlistStatus, ApiWaitlistStatus>,
};
