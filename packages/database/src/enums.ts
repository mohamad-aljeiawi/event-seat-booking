import type {
  HoldStatus as ApiHoldStatus,
  SeatStatus as ApiSeatStatus,
  WaitlistStatus as ApiWaitlistStatus,
} from '@app/contracts';

/**
 * Every native PostgreSQL enum type the migrations create, value for value and in order. The
 * database is the source of truth: `pnpm enums` parses the migrations and fails if this differs.
 */
export const DB_ENUMS = {
  hold_status: ['ACTIVE', 'CONFIRMED', 'EXPIRED', 'CANCELLED'],
  waitlist_status: ['WAITING', 'OFFERED', 'CANCELLED'],
  seat_availability: ['FREE', 'HELD', 'RELEASING', 'BOOKED'],
} as const;

export type HoldStatus = (typeof DB_ENUMS.hold_status)[number];
export type WaitlistStatus = (typeof DB_ENUMS.waitlist_status)[number];
export type SeatAvailability = (typeof DB_ENUMS.seat_availability)[number];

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
  /**
   * How one viewer sees a seat of `seat_states`. Seats held back for the queue look held to
   * everyone, the holder included: they are no longer theirs.
   */
  seatStatus(
    availability: SeatAvailability,
    holderId: string | null,
    viewerId: string,
  ): ApiSeatStatus {
    switch (availability) {
      case 'FREE':
        return 'free';
      case 'HELD':
        return holderId === viewerId ? 'mine' : 'held';
      case 'RELEASING':
        return 'held';
      case 'BOOKED':
        return 'booked';
    }
  },
};
