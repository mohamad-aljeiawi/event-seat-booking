import type { ErrorCode } from '@app/contracts';

/** A message, or one message per plural form (`Intl.PluralRules`), `other` always present. */
export type Message = string | ({ other: string } & Partial<Record<Intl.LDMLPluralRule, string>>);

export const en = {
  app: {
    title: 'Event Seat Booking',
    language: 'Language',
    languageName: 'English',
    loading: 'Loading…',
    close: 'Close',
  },
  event: {
    loadFailed: 'The event could not be loaded. Try again in a moment.',
    startsAt: 'Starts {local} ({timezone} {venue})',
  },
  name: {
    label: 'Your name',
    save: 'Save',
    change: 'Change',
    changeTitle: 'Change name',
    signedInAs: 'Booking as {name}',
    required: 'Enter your name to see your seats and hold them.',
    invalid: 'A name is 1 to {max} characters.',
  },
  seats: {
    title: 'Seat map',
    section: 'Section {section}',
    row: 'Row {row}',
    legend: 'Legend',
    stage: 'Stage',
    freeCount: { one: '{count} free', other: '{count} free' },
    full: 'Full',
    count: '{count} of {max}',
    free: 'Free',
    held: 'Held',
    booked: 'Booked',
    mine: 'Mine',
    selected: 'Selected',
    selectHint: 'Select up to {max} free seats, then press Hold.',
    selection: { one: 'Selected: {seats}', other: 'Selected ({count}): {seats}' },
    maxReached: 'You can hold at most {max} seats at once.',
    clear: 'Clear selection',
    hold: 'Hold',
    holding: 'Holding…',
    retryPending: 'Your last hold request did not get an answer. Press Hold to try again safely.',
    loadFailed: 'The seat map could not be refreshed. Retrying…',
  },
  live: {
    reconnecting: 'Live updates were interrupted. Reconnecting…',
  },
  hold: {
    title: 'Your hold',
    offerTitle: 'A waitlist offer for you',
    offerNotice:
      'Seats were released and offered to you from the waitlist. Confirm before the time runs out, or they go to the next person.',
    seats: 'Seats: {seats}',
    expiresIn: 'Expires in {time}',
    confirm: 'Confirm',
    cancel: 'Cancel',
    confirmed: 'Booked: {seats}.',
    cancelled: 'Hold cancelled. The seats were released.',
    expired: 'Your hold on {seats} expired. The seats were released.',
  },
  suggestion: {
    gapTitle: 'Take one of these instead:',
    gapTake: 'Hold {seats}',
    unavailableTake: 'Hold available seats instead: {seats}',
    unavailableWaitlist: 'Join the waitlist for section {section} ({count} seats)',
  },
  waitlist: {
    title: 'Waitlist',
    intro: 'Section full? Join its waitlist: when seats are released, you may get an offer.',
    count: 'Seats',
    join: 'Join waitlist',
    joined: 'You joined the waitlist for section {section}.',
    entry: { one: 'Section {section}, {count} seat', other: 'Section {section}, {count} seats' },
    position: 'Position {position} in the queue',
    leave: 'Leave waitlist',
    none: 'You are not on a waitlist.',
    left: 'You left the waitlist.',
    status: { waiting: 'Waiting', offered: 'Offered', cancelled: 'Cancelled' },
  },
  tickets: {
    title: 'My tickets',
  },
  bookings: {
    title: 'Your bookings',
    none: 'No bookings yet.',
    item: 'Booked {time}: {seats}',
  },
  network: {
    failed: 'The server could not be reached. Check your connection and try again.',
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
