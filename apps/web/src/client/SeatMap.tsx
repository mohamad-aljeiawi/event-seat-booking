import type { Event, Seat } from '@app/contracts';
import { messages, type Locale } from '@app/i18n';

import { SEAT_LOOK, row } from './styles.ts';
import { text } from './text.ts';

interface Props {
  locale: Locale;
  event: Event;
  seats: readonly Seat[];
  selection: readonly string[];
  onToggle(seatId: string): void;
}

/** Every section, row and seat, each status with its own look. Only free seats can be selected. */
export function SeatMap({ locale, event, seats, selection, onToggle }: Props) {
  const t = messages[locale].seats;
  const chosen = new Set(selection);
  return (
    <section aria-labelledby="seat-map-title">
      <h2 id="seat-map-title">{t.title}</h2>
      <Legend locale={locale} />
      <div style={{ ...row, alignItems: 'flex-start', gap: '1.5rem' }}>
        {event.sections.map((section) => {
          const inSection = seats.filter((s) => s.section === section);
          const rows = [...new Set(inSection.map((s) => s.row))].sort((a, b) => a - b);
          return (
            <div key={section}>
              <h3 style={{ margin: '0.5rem 0' }}>{text(locale, t.section, { section })}</h3>
              {rows.map((r) => (
                <div key={r} style={{ display: 'flex', gap: 2, marginBottom: 2 }}>
                  <span style={{ width: '3.5rem', fontSize: 12 }}>
                    {text(locale, t.row, { row: r })}
                  </span>
                  {inSection
                    .filter((s) => s.row === r)
                    .sort((a, b) => a.number - b.number)
                    .map((seat) => {
                      const selected = chosen.has(seat.seatId);
                      const look = selected ? 'selected' : seat.status;
                      const label = `${seat.seatId}: ${selected ? t.selected : t[seat.status]}`;
                      return (
                        <button
                          key={seat.seatId}
                          type="button"
                          title={label}
                          aria-label={label}
                          aria-pressed={selected}
                          disabled={seat.status !== 'free' && !selected}
                          onClick={() => onToggle(seat.seatId)}
                          style={{
                            ...SEAT_LOOK[look],
                            width: 26,
                            height: 24,
                            padding: 0,
                            fontSize: 11,
                            borderRadius: 4,
                            cursor: seat.status === 'free' ? 'pointer' : 'default',
                          }}
                        >
                          <bdi dir="ltr">{seat.number}</bdi>
                        </button>
                      );
                    })}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Legend({ locale }: { locale: Locale }) {
  const t = messages[locale].seats;
  const looks = ['free', 'held', 'booked', 'mine', 'selected'] as const;
  return (
    <div style={row} aria-label={t.legend}>
      {looks.map((look) => (
        <span key={look} style={row}>
          <span
            aria-hidden
            style={{
              ...SEAT_LOOK[look],
              display: 'inline-block',
              width: 18,
              height: 16,
              borderRadius: 3,
            }}
          />
          {t[look]}
        </span>
      ))}
    </div>
  );
}
