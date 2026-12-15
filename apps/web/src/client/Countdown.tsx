import { AlarmClockIcon } from 'lucide-react';

import { messages, type Locale } from '@app/i18n';
import { cn } from 'cn';

import { richText } from './text.ts';
import { formatCountdown, secondsLeft, useNow } from './time.ts';

const WARN_FROM_SECONDS = 60;

/** `Expires in 9:05`, the time large; in the warning colour, with an alarm, in its last minute. */
export function Countdown({ locale, expiresAt }: { locale: Locale; expiresAt: string }) {
  const left = secondsLeft(expiresAt, useNow());
  const warn = left <= WARN_FROM_SECONDS;
  return (
    <p
      role="timer"
      aria-live="off"
      data-warning={warn}
      className={cn(
        'flex items-center gap-2 text-sm text-muted-foreground',
        warn && 'font-medium text-warning',
      )}
    >
      {warn && <AlarmClockIcon className="size-5 shrink-0" aria-hidden />}
      <span className="flex items-baseline gap-2">
        {richText(locale, messages[locale].hold.expiresIn, {
          time: (
            <span
              dir="ltr"
              className={cn(
                'text-3xl font-semibold tracking-tight tabular-nums',
                warn ? 'text-warning' : 'text-foreground',
              )}
            >
              {formatCountdown(locale, left)}
            </span>
          ),
        })}
      </span>
    </p>
  );
}
