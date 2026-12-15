import type { Seat } from '@app/contracts';
import { errorMessage, messages, seatList, type Locale } from '@app/i18n';

import type { ApiError } from './api.ts';
import { noticeLook, row } from './styles.ts';
import { suggestInstead } from './suggest.ts';
import { text } from './text.ts';
import { secondsLeft, useNow } from './time.ts';

/** What the page tells the user after an action. Kept as data, so a language switch re-renders it. */
export type Notice =
  | {
      kind: 'error';
      error: ApiError;
      /** The seats the failed hold asked for. */
      requested?: string[];
      /** When the error arrived (this device's clock): the start of the RATE_LIMITED countdown. */
      at: number;
    }
  | { kind: 'network' }
  | { kind: 'info'; render(locale: Locale): string };

interface Props {
  locale: Locale;
  notice: Notice;
  seats: readonly Seat[];
  busy: boolean;
  onHold(seatIds: string[]): void;
  onJoinWaitlist(section: string, count: number): void;
}

export function NoticeBox({ locale, notice, seats, busy, onHold, onJoinWaitlist }: Props) {
  const now = useNow();
  if (notice.kind === 'info')
    return (
      <p style={noticeLook.info} role="status">
        {notice.render(locale)}
      </p>
    );
  if (notice.kind === 'network')
    return (
      <p style={noticeLook.error} role="alert">
        {messages[locale].network.failed}
      </p>
    );

  const { code, details } = notice.error;
  const t = messages[locale].suggestion;

  if (code === 'RATE_LIMITED') {
    const left = secondsLeft(notice.at + (details.retryAfterSeconds ?? 0) * 1000, now);
    if (left === 0) return null;
    return (
      <p style={noticeLook.error} role="alert">
        {errorMessage(locale, code, { retryAfterSeconds: left })}
      </p>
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
    <div style={noticeLook.error} role="alert">
      <p style={{ marginTop: 0 }}>{errorMessage(locale, code, details)}</p>
      {code === 'SEAT_GAP' && actions.length > 0 && <p>{t.gapTitle}</p>}
      {actions.length > 0 && (
        <div style={row}>
          {actions.map((action) => (
            <button key={action.label} type="button" disabled={busy} onClick={action.run}>
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
