import type { ReactNode } from 'react';

import { MAX_SEATS_PER_HOLD, type MeResponse } from '@app/contracts';
import { messages, seatList, type Locale } from '@app/i18n';

import { Button } from '@/components/ui/button';

import { Countdown } from './Countdown.tsx';
import { SeatChips } from './SeatChips.tsx';
import { richText, text } from './text.ts';

type ActiveHold = NonNullable<MeResponse['activeHold']>;

interface Props {
  locale: Locale;
  selection: readonly string[];
  /** The user's own hold; a waitlist offer shows in its banner instead. */
  hold: ActiveHold | null;
  busy: boolean;
  rateLimited: boolean;
  retryPending: boolean;
  notice: ReactNode;
  onHold(): void;
  onClear(): void;
  onConfirm(): void;
  onCancel(): void;
}

/**
 * The bar at the bottom of the screen: the selection with Clear and Hold, or the hold's countdown
 * with Confirm and Cancel, and what those actions answered.
 */
export function ActionBar(props: Props) {
  const { locale, selection, hold, busy } = props;
  const t = messages[locale];
  return (
    <div className="sticky bottom-0 z-30 border-t bg-card shadow-[0_-6px_20px_-12px_rgb(0_0_0/0.25)]">
      <div className="mx-auto w-full max-w-screen-2xl space-y-3 px-4 py-3 sm:px-6">
        {props.notice}
        {hold !== null && (
          <section
            aria-labelledby="hold-title"
            className="flex flex-wrap items-center gap-x-8 gap-y-3"
          >
            <div className="min-w-0 space-y-1">
              <h2 id="hold-title" className="font-semibold">
                {t.hold.title}
              </h2>
              <p className="text-sm text-muted-foreground">
                {richText(locale, t.hold.seats, { seats: <SeatChips seatIds={hold.seatIds} /> })}
              </p>
            </div>
            <Countdown locale={locale} expiresAt={hold.expiresAt} />
            <div className="ms-auto flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-10 px-4"
                disabled={busy}
                onClick={props.onCancel}
              >
                {t.hold.cancel}
              </Button>
              <Button
                type="button"
                className="h-10 px-6 text-base"
                disabled={busy}
                onClick={props.onConfirm}
              >
                {t.hold.confirm}
              </Button>
            </div>
          </section>
        )}
        {(hold === null || selection.length > 0) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {selection.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {text(locale, t.seats.selectHint, { max: MAX_SEATS_PER_HOLD })}
              </p>
            ) : (
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                <p className="sr-only">
                  {text(
                    locale,
                    t.seats.selection,
                    { count: selection.length, seats: seatList(locale, selection) },
                    selection.length,
                  )}
                </p>
                <span aria-hidden>
                  <SeatChips seatIds={selection} />
                </span>
                <span className="text-sm font-medium text-muted-foreground tabular-nums">
                  {text(locale, t.seats.count, {
                    count: selection.length,
                    max: MAX_SEATS_PER_HOLD,
                  })}
                </span>
              </div>
            )}
            {props.retryPending && (
              <p role="status" className="text-sm font-medium text-warning">
                {t.seats.retryPending}
              </p>
            )}
            <div className="ms-auto flex gap-2">
              <Button
                type="button"
                variant="ghost"
                className="h-10 px-4"
                disabled={selection.length === 0 || busy}
                onClick={props.onClear}
              >
                {t.seats.clear}
              </Button>
              <Button
                type="button"
                className="h-10 min-w-28 px-6 text-base"
                disabled={selection.length === 0 || busy || props.rateLimited}
                onClick={props.onHold}
              >
                {busy ? t.seats.holding : t.seats.hold}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
