import type { MeResponse } from '@app/contracts';
import { messages, seatList, type Locale } from '@app/i18n';

import { box, noticeLook, row } from './styles.ts';
import { text } from './text.ts';
import { formatCountdown, secondsLeft, useNow } from './time.ts';

type ActiveHold = NonNullable<MeResponse['activeHold']>;

interface Props {
  locale: Locale;
  hold: ActiveHold;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
}

/** The user's active hold, or a waitlist offer, with its live countdown, Confirm and Cancel. */
export function HoldPanel({ locale, hold, busy, onConfirm, onCancel }: Props) {
  const t = messages[locale].hold;
  const left = secondsLeft(hold.expiresAt, useNow());
  return (
    <section
      aria-labelledby="hold-title"
      role={hold.fromWaitlist ? 'alert' : undefined}
      style={hold.fromWaitlist ? noticeLook.offer : { ...box, borderColor: '#1565c0' }}
    >
      <h2 id="hold-title" style={{ marginTop: 0 }}>
        {hold.fromWaitlist ? t.offerTitle : t.title}
      </h2>
      {hold.fromWaitlist && <p>{t.offerNotice}</p>}
      <p>{text(locale, t.seats, { seats: seatList(locale, hold.seatIds) })}</p>
      <p style={{ fontSize: '1.5rem', fontWeight: 'bold' }} aria-live="off">
        {text(locale, t.expiresIn, { time: formatCountdown(locale, left) })}
      </p>
      <div style={row}>
        <button type="button" disabled={busy} onClick={onConfirm}>
          {t.confirm}
        </button>
        <button type="button" disabled={busy} onClick={onCancel}>
          {t.cancel}
        </button>
      </div>
    </section>
  );
}
