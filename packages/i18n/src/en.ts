import type { ErrorCode } from '@app/contracts';

/** A message, or one message per plural form (`Intl.PluralRules`), `other` always present. */
export type Message = string | ({ other: string } & Partial<Record<Intl.LDMLPluralRule, string>>);

export const en = {
  app: {
    title: 'Event Seat Booking',
    language: 'Language',
  },
  event: {
    loadFailed: 'The event could not be loaded. Try again in a moment.',
  },
  errors: {
    INVALID_REQUEST: 'The request is not valid.',
    NOT_FOUND: 'Not found.',
    EVENT_NOT_FOUND: 'This event does not exist.',
    HOLD_NOT_FOUND: 'This hold does not exist.',
    WAITLIST_ENTRY_NOT_FOUND: 'This waitlist entry does not exist.',
    WAITLIST_ENTRY_NOT_ACTIVE:
      'This waitlist entry is no longer waiting: it already got an offer or was cancelled.',
    SEAT_UNAVAILABLE: { one: 'Seat {seats} is not free', other: 'Seats {seats} are not free' },
    SEAT_GAP: {
      one: 'This would leave seat {seats} alone in its row. Choose seats that leave no single gap.',
      other:
        'This would leave seats {seats} alone in their rows. Choose seats that leave no single gap.',
    },
    ACTIVE_HOLD_EXISTS: 'You already hold seats. Confirm or cancel that hold first.',
    ON_WAITLIST: 'You are on the waitlist. Leave the waitlist before holding seats.',
    HOLD_EXPIRED: 'This hold has expired. The seats were released.',
    HOLD_NOT_ACTIVE: 'This hold is no longer active: it was already confirmed or cancelled.',
    ALREADY_ON_WAITLIST:
      'You are already on the waitlist for this event. Leave it first to join another section.',
    SEATS_AVAILABLE: 'This section has enough free seats. Hold them directly.',
    IDEMPOTENCY_KEY_REUSED: 'This Idempotency-Key was already used for a different request.',
    RATE_LIMITED: {
      one: 'Too many hold requests. Try again in {seconds} second.',
      other: 'Too many hold requests. Try again in {seconds} seconds.',
    },
    INTERNAL_ERROR: 'Something went wrong on our side. Try again.',
  } satisfies Record<ErrorCode, Message>,
};

type Shape<T> = {
  [K in keyof T]: T[K] extends string
    ? string
    : T[K] extends { other: string }
      ? Message
      : Shape<T[K]>;
};

/** The shape every language must fill: the same keys as English. */
export type Messages = Shape<typeof en>;
