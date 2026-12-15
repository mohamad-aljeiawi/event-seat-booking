import { CalendarDaysIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { Event } from '@app/contracts';
import { LOCALES, messages, type Locale } from '@app/i18n';
import { cn } from 'cn';

import type { LiveStatus } from './live.ts';
import { text } from './text.ts';
import { formatStart } from './time.ts';

interface Props {
  locale: Locale;
  event: Event | undefined;
  onLocale(locale: Locale): void;
  /** The user's controls, before the language switch. */
  children?: ReactNode;
}

/** The event, its start time as the brief writes it, the user's controls and the language. */
export function PageHeader({ locale, event, onLocale, children }: Props) {
  const t = messages[locale];
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex w-full max-w-screen-2xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
        <div className="me-auto min-w-0">
          <p className="text-xs font-medium text-muted-foreground">{t.app.title}</p>
          {event !== undefined && (
            <>
              <h1 className="text-2xl font-semibold tracking-tight">{event.name}</h1>
              <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                <CalendarDaysIcon className="size-4 shrink-0" aria-hidden />
                {text(locale, t.event.startsAt, {
                  ...formatStart(locale, event.startsAt, event.timezone),
                  timezone: event.timezone,
                })}
              </p>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {children}
          <div
            role="group"
            aria-label={t.app.language}
            className="inline-flex rounded-lg bg-muted p-0.5"
          >
            {LOCALES.map((l) => (
              <button
                key={l}
                type="button"
                lang={l}
                aria-pressed={l === locale}
                onClick={() => onLocale(l)}
                className={cn(
                  'rounded-md px-3 py-1 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  l === locale
                    ? 'bg-card font-medium text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {messages[l].app.languageName}
              </button>
            ))}
          </div>
        </div>
      </div>
    </header>
  );
}

/** Whether the live seat updates are arriving: a dot, and words only while they are interrupted. */
export function ConnectionIndicator({ locale, status }: { locale: Locale; status: LiveStatus }) {
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden
        className={cn(
          'size-2 shrink-0 rounded-full',
          status === 'live' && 'bg-primary',
          status === 'connecting' && 'bg-muted-foreground/40',
          status === 'reconnecting' && 'animate-pulse bg-warning',
        )}
      />
      {status === 'reconnecting' && messages[locale].live.reconnecting}
    </span>
  );
}
