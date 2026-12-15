import { CircleAlertIcon, InfoIcon, TimerIcon, WifiOffIcon } from 'lucide-react';

import type { Seat } from '@app/contracts';
import { errorMessage, messages, seatList, type Locale } from '@app/i18n';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

import type { ApiError } from './api.ts';
import { suggestInstead } from './suggest.ts';
import { text } from './text.ts';
import { secondsLeft, useNow } from './time.ts';

/**
 * Where a notice shows: next to the action that caused it. `hold` is the offer banner while
 * there is one, the action bar otherwise.
 */
export type NoticePlace = 'bar' | 'hold' | 'tickets' | `section:${string}`;

/** What the page tells the user after an action. Kept as data, so a language switch re-renders it. */
export type Notice = { place: NoticePlace } & (
  | {
      kind: 'error';
      error: ApiError;
      /** The seats the failed hold asked for. */
      requested?: string[];
      /** When the error arrived (this device's clock): the start of the RATE_LIMITED countdown. */
      at: number;
    }
  | { kind: 'network' }
  | { kind: 'info'; render(locale: Locale): string }
);

interface Props {
  locale: Locale;
  notice: Notice;
  seats: readonly Seat[];
  busy: boolean;
  onHold(seatIds: string[]): void;
  onJoinWaitlist(section: string, count: number): void;
}

const errorLook = 'border-destructive/30 bg-destructive/5 text-destructive';

export function NoticeBox({ locale, notice, seats, busy, onHold, onJoinWaitlist }: Props) {
  const now = useNow();
  if (notice.kind === 'info')
    return (
      <Alert role="status" className="border-primary/25 bg-accent text-accent-foreground">
        <InfoIcon aria-hidden />
        <AlertDescription className="text-accent-foreground">
          {notice.render(locale)}
        </AlertDescription>
      </Alert>
    );
  if (notice.kind === 'network')
    return (
      <Alert variant="destructive" className={errorLook}>
        <WifiOffIcon aria-hidden />
        <AlertDescription>{messages[locale].network.failed}</AlertDescription>
      </Alert>
    );

  const { code, details } = notice.error;
  const t = messages[locale].suggestion;

  if (code === 'RATE_LIMITED') {
    const left = secondsLeft(notice.at + (details.retryAfterSeconds ?? 0) * 1000, now);
    if (left === 0) return null;
    return (
      <Alert variant="destructive" className={errorLook}>
        <TimerIcon aria-hidden />
        <AlertDescription className="tabular-nums">
          {errorMessage(locale, code, { retryAfterSeconds: left })}
        </AlertDescription>
      </Alert>
    );
  }

  const actions: { label: string; run(): void }[] = [];
  const requested = notice.requested ?? [];

  if (code === 'SEAT_GAP') {
    for (const block of details.alternatives ?? []) {
      const rowOf = (id: string) => id.split('-').slice(0, 2).join('-');
      const blockRow = rowOf(block[0] ?? '');
      const instead = [...requested.filter((id) => rowOf(id) !== blockRow), ...block];
      actions.push({
        label: text(locale, t.gapTake, { seats: seatList(locale, block) }),
        run: () => onHold(instead),
      });
    }
  }

  if (code === 'SEAT_UNAVAILABLE') {
    const near = details.unavailable?.[0] ?? requested[0];
    if (near !== undefined) {
      const section = near.split('-')[0] ?? '';
      const count = Math.max(1, requested.filter((id) => id.startsWith(`${section}-`)).length);
      const suggestion = suggestInstead(seats, section, count, near);
      if (suggestion.kind === 'seats')
        actions.push({
          label: text(locale, t.unavailableTake, { seats: seatList(locale, suggestion.seatIds) }),
          run: () => onHold(suggestion.seatIds),
        });
      if (suggestion.kind === 'waitlist')
        actions.push({
          label: text(locale, t.unavailableWaitlist, { section, count }, count),
          run: () => onJoinWaitlist(section, count),
        });
    }
  }

  return (
    <Alert variant="destructive" className={errorLook}>
      <CircleAlertIcon aria-hidden />
      <AlertDescription className="space-y-2 text-destructive">
        <p>{errorMessage(locale, code, details)}</p>
        {code === 'SEAT_GAP' && actions.length > 0 && (
          <p className="text-foreground">{t.gapTitle}</p>
        )}
        {actions.length > 0 && (
          <div className="flex flex-wrap gap-2 pt-1">
            {actions.map((action) => (
              <Button
                key={action.label}
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={action.run}
              >
                {action.label}
              </Button>
            ))}
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}
