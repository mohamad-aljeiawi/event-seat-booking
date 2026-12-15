import type { MeResponse } from '@app/contracts';
import { messages, seatList, type Locale } from '@app/i18n';

import { box } from './styles.ts';
import { text } from './text.ts';
import { formatMoment } from './time.ts';

/** The user's confirmed seats. */
export function BookingsList({
  locale,
  bookings,
}: {
  locale: Locale;
  bookings: MeResponse['bookings'];
}) {
  const t = messages[locale].bookings;
  return (
    <section aria-labelledby="bookings-title" style={box}>
      <h2 id="bookings-title" style={{ marginTop: 0 }}>
        {t.title}
      </h2>
      {bookings.length === 0 ? (
        <p>{t.none}</p>
      ) : (
        <ul>
          {bookings.map((b) => (
            <li key={b.bookingId}>
              {text(locale, t.item, {
                time: formatMoment(locale, b.bookedAt),
                seats: seatList(locale, b.seatIds),
              })}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
