import type { ErrorCode, ErrorDetails } from '@app/contracts';

import { ar } from './ar.ts';
import { en, type Message, type Messages } from './en.ts';

export const LOCALES = ['en', 'ar'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'en';

export const messages: Record<Locale, Messages> = { en, ar };
export type { Message, Messages };

export function directionOf(locale: Locale): 'ltr' | 'rtl' {
  return locale === 'ar' ? 'rtl' : 'ltr';
}

// Unicode left-to-right isolate: keeps `B-4-7` in its order inside a right-to-left line.
const LTR_ISOLATE = '\u2066';
const POP_ISOLATE = '\u2069';

/** The text for an error code, with its seat ids and seconds filled in. */
export function errorMessage(locale: Locale, code: ErrorCode, details: ErrorDetails = {}): string {
  const seats = details.unavailable ?? details.isolated ?? [];
  const seconds = details.retryAfterSeconds;
  const count = code === 'RATE_LIMITED' ? (seconds ?? 0) : seats.length;
  return fill(pick(messages[locale].errors[code], locale, count), {
    seats: seatList(locale, seats),
    seconds: seconds === undefined ? '' : new Intl.NumberFormat(locale).format(seconds),
  });
}

/** Seat ids as a list in the language (`B-4-7 and B-4-8`); in Arabic each id stays left to right. */
export function seatList(locale: Locale, seatIds: readonly string[]): string {
  const ids =
    locale === 'ar' ? seatIds.map((s) => `${LTR_ISOLATE}${s}${POP_ISOLATE}`) : [...seatIds];
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(ids);
}

/** Picks the plural form of a message for `count`. */
export function pick(message: Message, locale: Locale, count: number): string {
  if (typeof message === 'string') return message;
  const form = new Intl.PluralRules(locale).select(count);
  return message[form] ?? message.other;
}

/** Replaces each `{name}` with its value. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
