import { useEffect, useState } from 'react';

import type { Locale } from '@app/i18n';

/** The current time, re-rendered every `everyMs`: drives the countdowns. */
export function useNow(everyMs = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

/** Whole seconds from `now` until `until` (ISO 8601 or epoch ms), never below 0. */
export function secondsLeft(until: string | number, now: number): number {
  const end = typeof until === 'number' ? until : Date.parse(until);
  return Math.max(0, Math.ceil((end - now) / 1000));
}

/** `9:05` */
export function formatCountdown(locale: Locale, seconds: number): string {
  const number = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });
  return `${new Intl.NumberFormat(locale).format(Math.floor(seconds / 60))}:${number.format(seconds % 60)}`;
}

/**
 * The event's start as the brief writes it: `Sun 20 June, 21:00` in the viewer's own timezone,
 * and `20:00` in the event's.
 */
export function formatStart(
  locale: Locale,
  startsAt: string,
  timezone: string,
): { local: string; venue: string } {
  const date = new Date(startsAt);
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'long' });
  return {
    local: `${day.format(date)}, ${new Intl.DateTimeFormat(locale, time).format(date)}`,
    venue: new Intl.DateTimeFormat(locale, { ...time, timeZone: timezone }).format(date),
  };
}

/** A moment in the viewer's own timezone, date and time. */
export function formatMoment(locale: Locale, iso: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(iso),
  );
}
