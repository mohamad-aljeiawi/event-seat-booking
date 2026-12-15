import { BellRingIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { MeResponse } from '@app/contracts';
import { messages, type Locale } from '@app/i18n';

import { Button } from '@/components/ui/button';

import { Countdown } from './Countdown.tsx';
import { SeatChips } from './SeatChips.tsx';
import { richText } from './text.ts';

interface Props {
  locale: Locale;
  offer: NonNullable<MeResponse['activeHold']>;
  busy: boolean;
  notice: ReactNode;
  onConfirm(): void;
  onCancel(): void;
}

/** A waitlist offer: seats the workers held for the user, with their own countdown. */
export function OfferBanner({ locale, offer, busy, notice, onConfirm, onCancel }: Props) {
  const t = messages[locale].hold;
  return (
    <section
      role="alert"
      aria-labelledby="offer-title"
      className="space-y-4 rounded-xl border-2 border-primary bg-accent p-4 shadow-sm sm:p-5"
    >
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <div className="flex min-w-0 flex-1 basis-80 gap-3">
          <BellRingIcon className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
          <div className="space-y-2">
            <h2 id="offer-title" className="text-lg font-semibold text-accent-foreground">
              {t.offerTitle}
            </h2>
            <p className="text-sm">{t.offerNotice}</p>
            <p className="text-sm">
              {richText(locale, t.seats, { seats: <SeatChips seatIds={offer.seatIds} /> })}
            </p>
          </div>
        </div>
        <Countdown locale={locale} expiresAt={offer.expiresAt} />
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="h-10 px-4"
            disabled={busy}
            onClick={onCancel}
          >
            {t.cancel}
          </Button>
          <Button type="button" className="h-10 px-6 text-base" disabled={busy} onClick={onConfirm}>
            {t.confirm}
          </Button>
        </div>
      </div>
      {notice}
    </section>
  );
}
