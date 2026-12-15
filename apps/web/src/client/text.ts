import { Fragment, createElement, type ReactNode } from 'react';

import { fill, pick, type Locale, type Message } from '@app/i18n';

const numberValues = (locale: Locale, values: Record<string, string | number>) => {
  const number = new Intl.NumberFormat(locale);
  return Object.fromEntries(
    Object.entries(values).map(([k, v]) => [k, typeof v === 'number' ? number.format(v) : v]),
  );
};

/** A label in `locale`, its plural form chosen by `count`, numbers written the language's way. */
export function text(
  locale: Locale,
  message: Message,
  values: Record<string, string | number> = {},
  count = 0,
): string {
  return fill(pick(message, locale, count), numberValues(locale, values));
}

/** A label whose `{name}` values are elements, such as seat chips inside a sentence. */
export function richText(
  locale: Locale,
  message: Message,
  values: Record<string, ReactNode>,
  count = 0,
): ReactNode {
  const parts = pick(message, locale, count).split(/\{(\w+)\}/);
  return parts.map((part, i) =>
    createElement(Fragment, { key: i }, i % 2 === 0 ? part : (values[part] ?? `{${part}}`)),
  );
}
