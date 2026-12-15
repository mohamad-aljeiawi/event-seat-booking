import { LOCALES, type Locale } from '@app/i18n';

/** A request sent with an Idempotency-Key whose answer has not arrived yet (ASSUMPTIONS 3.3). */
export interface PendingHold {
  seatIds: string[];
  key: string;
}

export interface PendingConfirm {
  holdId: string;
  key: string;
}

const NAME = 'esb.name';
const LOCALE = 'esb.locale';
// Per name, so two people sharing a browser never reuse each other's key.
const pendingHoldKey = (name: string): string => `esb.pendingHold.${name}`;
const pendingConfirmKey = (name: string): string => `esb.pendingConfirm.${name}`;

export const storage = {
  name: (): string => localStorage.getItem(NAME) ?? '',
  setName: (name: string): void => localStorage.setItem(NAME, name),

  locale: (): Locale | undefined => {
    const value = localStorage.getItem(LOCALE);
    return LOCALES.find((l) => l === value);
  },
  setLocale: (locale: Locale): void => localStorage.setItem(LOCALE, locale),

  pendingHold: (name: string): PendingHold | undefined => read(pendingHoldKey(name)),
  setPendingHold: (name: string, value: PendingHold | undefined): void =>
    write(pendingHoldKey(name), value),

  pendingConfirm: (name: string): PendingConfirm | undefined => read(pendingConfirmKey(name)),
  setPendingConfirm: (name: string, value: PendingConfirm | undefined): void =>
    write(pendingConfirmKey(name), value),
};

function read<T>(key: string): T | undefined {
  try {
    const value = localStorage.getItem(key);
    return value === null ? undefined : (JSON.parse(value) as T);
  } catch {
    return undefined;
  }
}

function write(key: string, value: unknown): void {
  if (value === undefined) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(value));
}
