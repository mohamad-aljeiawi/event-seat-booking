import { TicketIcon } from 'lucide-react';

import type { MeResponse } from '@app/contracts';
import { messages, type Locale } from '@app/i18n';

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

import { SeatChips } from './SeatChips.tsx';
import { richText } from './text.ts';
import { formatMoment } from './time.ts';

/** The user's confirmed seats; undefined while they load. */
export function BookingsList({
  locale,
  bookings,
}: {
  locale: Locale;
  bookings: MeResponse['bookings'] | undefined;
}) {
  const t = messages[locale].bookings;
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>
          <h3>{t.title}</h3>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {bookings === undefined ? (
          <Skeleton className="h-14" />
        ) : bookings.length === 0 ? (
          <p className="flex items-center gap-2 text-muted-foreground">
            <TicketIcon className="size-4 shrink-0" aria-hidden />
            {t.none}
          </p>
        ) : (
          <ul className="space-y-2">
            {bookings.map((b) => (
              <li key={b.bookingId} className="rounded-lg border bg-background p-2.5 leading-7">
                {richText(locale, t.item, {
                  time: (
                    <span className="text-muted-foreground">
                      {formatMoment(locale, b.bookedAt)}
                    </span>
                  ),
                  seats: <SeatChips seatIds={b.seatIds} />,
                })}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
