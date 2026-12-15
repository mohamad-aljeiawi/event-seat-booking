import { MAX_WAITLIST_COUNT, type WaitlistEntry } from '@app/contracts';
import { messages, type Locale } from '@app/i18n';

import { box, row } from './styles.ts';
import { text } from './text.ts';

interface Props {
  locale: Locale;
  sections: readonly string[];
  entries: readonly WaitlistEntry[];
  counts: Record<string, number>;
  busy: boolean;
  onCount(section: string, count: number): void;
  onJoin(section: string, count: number): void;
  onLeave(entryId: string): void;
}

/** A "Join waitlist" button per section, and the user's entries with their position. */
export function WaitlistPanel(props: Props) {
  const { locale, sections, entries, counts, busy } = props;
  const t = messages[locale].waitlist;
  const shown = entries.filter((e) => e.status !== 'cancelled');
  return (
    <section aria-labelledby="waitlist-title" style={box}>
      <h2 id="waitlist-title" style={{ marginTop: 0 }}>
        {t.title}
      </h2>
      {shown.length > 0 && (
        <ul>
          {shown.map((entry) => (
            <li key={entry.entryId} style={{ ...row, marginBottom: '0.5rem' }}>
              <span>
                {text(locale, t.entry, { section: entry.section, count: entry.count }, entry.count)}
              </span>
              <strong>
                {entry.position === null
                  ? t.status[entry.status]
                  : text(locale, t.position, { position: entry.position })}
              </strong>
              {entry.status === 'waiting' && (
                <button type="button" disabled={busy} onClick={() => props.onLeave(entry.entryId)}>
                  {t.leave}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p>{t.intro}</p>
      <div style={{ ...row, gap: '1rem' }}>
        {sections.map((section) => {
          const count = counts[section] ?? 1;
          return (
            <span key={section} style={row}>
              <label>
                {text(locale, messages[locale].seats.section, { section })}{' '}
                <select
                  aria-label={t.count}
                  value={count}
                  onChange={(e) => props.onCount(section, Number(e.target.value))}
                >
                  {Array.from({ length: MAX_WAITLIST_COUNT }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {new Intl.NumberFormat(locale).format(n)}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" disabled={busy} onClick={() => props.onJoin(section, count)}>
                {t.join}
              </button>
            </span>
          );
        })}
      </div>
    </section>
  );
}
