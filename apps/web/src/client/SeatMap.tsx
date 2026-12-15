import { CheckIcon, XIcon } from 'lucide-react';
import { useState, type KeyboardEvent, type ReactNode } from 'react';

import { MAX_WAITLIST_COUNT, type Event, type Seat, type SeatStatus } from '@app/contracts';
import { directionOf, messages, type Locale } from '@app/i18n';
import { cn } from 'cn';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';

import { text } from './text.ts';

type Look = SeatStatus | 'selected';

const LOOKS: readonly Look[] = ['free', 'selected', 'held', 'booked', 'mine'];

// Each look differs by shape or mark too, never by colour alone.
const LOOK_CLASS: Record<Look, string> = {
  free: 'border-neutral-500 bg-card text-neutral-700 hover:border-primary hover:bg-accent hover:text-accent-foreground',
  selected: 'border-primary bg-primary text-primary-foreground hover:bg-primary/85',
  mine: 'border-primary bg-primary text-primary-foreground',
  held: 'border-neutral-300 bg-[repeating-linear-gradient(135deg,var(--color-neutral-300)_0_2px,var(--color-neutral-100)_2px_5px)]',
  booked: 'border-neutral-600 bg-neutral-600 text-white',
};

const SEAT_CLASS =
  'grid size-6 shrink-0 place-items-center rounded-[5px] border text-[10px] leading-none font-medium tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card aria-disabled:cursor-not-allowed';

function SeatFace({ look, number }: { look: Look; number?: number }) {
  if (look === 'mine') return <CheckIcon className="size-3.5" strokeWidth={3} aria-hidden />;
  if (look === 'booked') return <XIcon className="size-3.5" strokeWidth={3} aria-hidden />;
  if (look === 'held' || number === undefined) return null;
  return <span aria-hidden>{number}</span>;
}

/** The stage and the legend, shown while the seats load too. */
function StageAndLegend({ locale }: { locale: Locale }) {
  const t = messages[locale].seats;
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="grid h-9 w-full max-w-2xl place-items-center rounded-b-[2rem] border border-t-0 bg-muted text-xs font-semibold tracking-[0.2em] text-muted-foreground uppercase">
        {t.stage}
      </div>
      <ul aria-label={t.legend} className="flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm">
        {LOOKS.map((look) => (
          <li key={look} className="flex items-center gap-2">
            <span aria-hidden className={cn(SEAT_CLASS, 'size-5', LOOK_CLASS[look])}>
              <SeatFace look={look} />
            </span>
            {t[look]}
          </li>
        ))}
      </ul>
    </div>
  );
}

const shell = 'space-y-6 rounded-xl bg-card p-4 ring-1 ring-foreground/10 sm:p-5';

/** The map's frame while the seats load. */
export function SeatMapSkeleton({ locale, event }: { locale: Locale; event: Event }) {
  return (
    <section aria-busy className={shell}>
      <h2 className="sr-only">{messages[locale].seats.title}</h2>
      <StageAndLegend locale={locale} />
      <p className="sr-only">{messages[locale].app.loading}</p>
      <div className="flex flex-wrap justify-center gap-x-8 gap-y-8">
        {event.sections.map((section) => (
          <Skeleton key={section} className="h-[19rem] w-[19rem]" />
        ))}
      </div>
    </section>
  );
}

interface Props {
  locale: Locale;
  event: Event;
  seats: readonly Seat[];
  selection: readonly string[];
  counts: Record<string, number>;
  busy: boolean;
  onToggle(seatId: string): void;
  onCount(section: string, count: number): void;
  onJoin(section: string, count: number): void;
  /** What a section's own actions answered, shown under its header. */
  noticeFor(section: string): ReactNode;
}

/**
 * Every section, row and seat. The venue reads left to right in both languages, so seat 1 is on
 * the same side for everyone. One tab stop per section; the arrow keys move between its seats.
 */
export function SeatMap(props: Props) {
  const { locale, event, seats } = props;
  const t = messages[locale].seats;
  return (
    <section aria-labelledby="seat-map-title" className={shell}>
      <h2 id="seat-map-title" className="sr-only">
        {t.title}
      </h2>
      <StageAndLegend locale={locale} />
      <div className="overflow-x-auto pb-1">
        <div dir="ltr" className="flex flex-wrap justify-center gap-x-8 gap-y-8">
          {event.sections.map((section) => (
            <SectionBlock
              key={section}
              {...props}
              section={section}
              seats={seats.filter((s) => s.section === section)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

function SectionBlock(props: Props & { section: string }) {
  const { locale, section, seats, selection, counts, busy } = props;
  const t = messages[locale];
  const chosen = new Set(selection);
  const [active, setActive] = useState<string | undefined>();
  const rows = [...new Set(seats.map((s) => s.row))].sort((a, b) => a - b);
  const byRow = new Map(
    rows.map((r) => [r, seats.filter((s) => s.row === r).sort((a, b) => a.number - b.number)]),
  );
  const free = seats.filter((s) => s.status === 'free').length;
  const count = counts[section] ?? 1;
  const title = text(locale, t.seats.section, { section });
  const notice = props.noticeFor(section);
  const focusable = seats.some((s) => s.seatId === active)
    ? active
    : byRow.get(rows[0] ?? -1)?.[0]?.seatId;

  function move(e: KeyboardEvent<HTMLDivElement>) {
    const current = seats.find((s) => s.seatId === focusable);
    if (current === undefined) return;
    const rowIndex = rows.indexOf(current.row);
    const inRow = byRow.get(current.row) ?? [];
    const at = inRow.indexOf(current);
    const pick = (r: number, i: number) => {
      const target = byRow.get(rows[Math.min(Math.max(r, 0), rows.length - 1)] ?? -1) ?? [];
      return target[Math.min(Math.max(i, 0), target.length - 1)];
    };
    const next: Record<string, Seat | undefined> = {
      ArrowRight: pick(rowIndex, at + 1),
      ArrowLeft: pick(rowIndex, at - 1),
      ArrowDown: pick(rowIndex + 1, at),
      ArrowUp: pick(rowIndex - 1, at),
      Home: pick(rowIndex, 0),
      End: pick(rowIndex, inRow.length - 1),
    };
    const target = next[e.key];
    if (target === undefined) return;
    e.preventDefault();
    setActive(target.seatId);
    document.getElementById(`seat-${target.seatId}`)?.focus();
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        dir={directionOf(locale)}
        className="flex w-0 min-w-full flex-wrap items-center gap-x-2 gap-y-2"
      >
        <h3 className="text-sm font-semibold">{title}</h3>
        {free === 0 ? (
          <Badge variant="secondary">{t.seats.full}</Badge>
        ) : (
          <span className="text-xs text-muted-foreground">
            {text(locale, t.seats.freeCount, { count: free }, free)}
          </span>
        )}
        <div className="ms-auto flex items-center gap-1.5">
          <NativeSelect
            size="sm"
            aria-label={t.waitlist.count}
            value={count}
            onChange={(e) => props.onCount(section, Number(e.target.value))}
          >
            {Array.from({ length: MAX_WAITLIST_COUNT }, (_, i) => i + 1).map((n) => (
              <NativeSelectOption key={n} value={n}>
                {new Intl.NumberFormat(locale).format(n)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <Button
            type="button"
            size="sm"
            variant={free === 0 ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => props.onJoin(section, count)}
          >
            {t.waitlist.join}
          </Button>
        </div>
      </div>
      {notice !== null && (
        <div dir={directionOf(locale)} className="w-0 min-w-full">
          {notice}
        </div>
      )}
      <div role="grid" aria-label={title} className="flex flex-col gap-1" onKeyDown={move}>
        {rows.map((r) => (
          <div role="row" key={r} className="flex items-center gap-1">
            <span
              role="rowheader"
              className="w-5 shrink-0 pe-1 text-end text-[11px] text-muted-foreground tabular-nums"
            >
              <span aria-hidden>{r}</span>
              <span className="sr-only">{text(locale, t.seats.row, { row: r })}</span>
            </span>
            {(byRow.get(r) ?? []).map((seat) => {
              const selected = chosen.has(seat.seatId);
              // A selected seat someone else took meanwhile shows what it is now, ringed as still selected.
              const look: Look = selected && seat.status === 'free' ? 'selected' : seat.status;
              const stale = selected && seat.status !== 'free';
              const selectable = seat.status === 'free' || selected;
              const label = `${seat.seatId}: ${t.seats[look]}`;
              return (
                <span role="gridcell" key={seat.seatId}>
                  <button
                    id={`seat-${seat.seatId}`}
                    type="button"
                    tabIndex={seat.seatId === focusable ? 0 : -1}
                    title={label}
                    aria-label={label}
                    aria-pressed={selected}
                    aria-disabled={!selectable}
                    onFocus={() => setActive(seat.seatId)}
                    onClick={() => {
                      if (selectable) props.onToggle(seat.seatId);
                    }}
                    className={cn(
                      SEAT_CLASS,
                      LOOK_CLASS[look],
                      stale && 'ring-2 ring-primary ring-offset-1 ring-offset-card',
                    )}
                  >
                    <SeatFace look={look} number={seat.number} />
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
