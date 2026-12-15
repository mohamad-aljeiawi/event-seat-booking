import { fill, pick, type Locale, type Message } from '@app/i18n';

/** A label in `locale`, its plural form chosen by `count`, numbers written the language's way. */
export function text(
  locale: Locale,
  message: Message,
  values: Record<string, string | number> = {},
  count = 0,
): string {
  const number = new Intl.NumberFormat(locale);
  const filled = Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, typeof v === 'number' ? number.format(v) : v]),
  );
  return fill(pick(message, locale, count), filled);
}
