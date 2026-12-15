'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  MAX_SEATS_PER_HOLD,
  USER_ID_MAX_LENGTH,
  userIdSchema,
  type Event,
  type LiveSeatChange,
  type MeResponse,
  type Seat,
} from '@app/contracts';
import { directionOf, LOCALES, messages, seatList, type Locale } from '@app/i18n';

import { createApi, outcomeUnknown, type Api, type ApiResult } from './api.ts';
import { BookingsList } from './BookingsList.tsx';
import { HoldPanel } from './HoldPanel.tsx';
import { applySeatChanges, subscribeToSeatChanges, type LiveStatus } from './live.ts';
import { NoticeBox, type Notice } from './NoticeBox.tsx';
import { SeatMap } from './SeatMap.tsx';
import { storage } from './storage.ts';
import { box, noticeLook, row } from './styles.ts';
import { text } from './text.ts';
import { formatStart } from './time.ts';
import { WaitlistPanel } from './WaitlistPanel.tsx';

interface Props {
  /** Undefined when the Next.js server could not load it. */
  event: Event | undefined;
  apiUrl: string;
}

/** How long after a failed read of the seat map the page reads it again. */
const READ_RETRY_MS = 2000;

const sameSeats = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join() === [...b].sort().join();

/** The whole page once it runs in the browser: the name and language live in local storage. */
export function BookingPage({ event, apiUrl }: Props) {
  const [ready, setReady] = useState(false);
  const [locale, setLocale] = useState<Locale>('en');
  const [name, setName] = useState('');
  const [draft, setDraft] = useState('');
  const [seats, setSeats] = useState<Seat[] | undefined>();
  const [seatsFailed, setSeatsFailed] = useState(false);
  const [me, setMe] = useState<MeResponse | undefined>();
  const [selection, setSelection] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice | undefined>();
  const [busy, setBusy] = useState(false);
  const [retryPending, setRetryPending] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [live, setLive] = useState<LiveStatus>('connecting');
  // The full read running now, for one name. `late`: seat changes pushed while it runs, applied on
  // top of it, since the read may predate them.
  const reading = useRef<{ api: Api; again: boolean; late: LiveSeatChange[] }>(undefined);
  const readRetry = useRef<ReturnType<typeof setTimeout>>(undefined);
  const meReads = useRef(0);
  const meNow = useRef<MeResponse | undefined>(undefined);
  const lastHold = useRef<MeResponse['activeHold']>(null);
  const endedHere = useRef(new Set<string>());

  useEffect(() => {
    setLocale(storage.locale() ?? 'en');
    const saved = storage.name();
    setName(saved);
    setDraft(saved);
    setReady(true);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = directionOf(locale);
    document.title = messages[locale].app.title;
  }, [locale]);

  const api = useMemo(() => (name === '' ? undefined : createApi(apiUrl, name)), [apiUrl, name]);

  // A new name: restore that name's unanswered hold request, if any (ASSUMPTIONS 3.3).
  useEffect(() => {
    setMe(undefined);
    setNotice(undefined);
    lastHold.current = null;
    const pending = name === '' ? undefined : storage.pendingHold(name);
    setSelection(pending?.seatIds ?? []);
    setRetryPending(pending !== undefined);
  }, [name]);

  const loadMe = useCallback(async () => {
    if (api === undefined) return;
    const read = ++meReads.current;
    const result = await api.me();
    // Only the latest read counts: an earlier one may answer last.
    if (result.ok && read === meReads.current) setMe(result.data);
  }, [api]);

  // The whole map and the user's state. A call while a read runs makes it read once more after.
  const refresh = useCallback(async () => {
    if (api === undefined || event === undefined) return;
    if (reading.current?.api === api) {
      reading.current.again = true;
      return;
    }
    const run = { api, again: false, late: [] as LiveSeatChange[] };
    reading.current = run;
    try {
      do {
        run.again = false;
        run.late = [];
        const [seatsResult] = await Promise.all([api.seats(event.id), loadMe()]);
        // A read for a name the page no longer shows.
        if (reading.current !== run) return;
        setSeatsFailed(!seatsResult.ok);
        if (seatsResult.ok) setSeats(applySeatChanges(seatsResult.data, run.late));
        else {
          clearTimeout(readRetry.current);
          readRetry.current = setTimeout(() => void refresh(), READ_RETRY_MS);
        }
      } while (run.again);
    } finally {
      if (reading.current === run) reading.current = undefined;
    }
  }, [api, event, loadMe]);

  useEffect(() => {
    if (event === undefined || api === undefined) return;
    setLive('connecting');
    const close = subscribeToSeatChanges(
      { apiUrl, eventId: event.id, name },
      {
        onSync: () => void refresh(),
        onSeats: (changes) => {
          if (reading.current?.api === api) reading.current.late.push(...changes);
          setSeats((current) => current && applySeatChanges(current, changes));
        },
        onMe: () => void loadMe(),
        onQueue: (section) => {
          const waiting = meNow.current?.waitlist.some(
            (e) => e.status === 'waiting' && e.section === section,
          );
          if (waiting === true) void loadMe();
        },
        onStatus: setLive,
      },
    );
    return () => {
      close();
      clearTimeout(readRetry.current);
    };
  }, [api, apiUrl, event, name, refresh, loadMe]);

  // A hold that disappeared at its expiry, not ended from this page, expired.
  useEffect(() => {
    meNow.current = me;
    if (me === undefined) return;
    const previous = lastHold.current;
    const current = me.activeHold;
    if (
      previous !== null &&
      previous.holdId !== current?.holdId &&
      !endedHere.current.has(previous.holdId) &&
      Date.parse(previous.expiresAt) <= Date.now() + 2000
    ) {
      const ids = previous.seatIds;
      setNotice({
        kind: 'info',
        render: (l) => text(l, messages[l].hold.expired, { seats: seatList(l, ids) }),
      });
    }
    lastHold.current = current;
    // The unanswered hold request was in fact created: nothing left to retry.
    const pending = storage.pendingHold(name);
    if (current !== null && pending !== undefined && sameSeats(pending.seatIds, current.seatIds)) {
      storage.setPendingHold(name, undefined);
      setRetryPending(false);
      setSelection([]);
    }
  }, [me, name]);

  async function run<T>(
    action: () => Promise<ApiResult<T>>,
    onOk: (data: T) => void,
    requested?: string[],
  ) {
    setBusy(true);
    const result = await action();
    setBusy(false);
    if (result.ok) onOk(result.data);
    else if (result.kind === 'network') setNotice({ kind: 'network' });
    else
      setNotice({ kind: 'error', error: result.error, requested: requested ?? [], at: Date.now() });
    await refresh();
    return result;
  }

  async function hold(seatIds: string[]) {
    if (api === undefined || event === undefined) return;
    const pending = storage.pendingHold(name);
    const key =
      pending !== undefined && sameSeats(pending.seatIds, seatIds)
        ? pending.key
        : crypto.randomUUID();
    // Saved before sending: a retry after a lost answer or a reload reuses the key.
    storage.setPendingHold(name, { seatIds, key });
    setSelection(seatIds);
    const result = await run(
      () => api.createHold(event.id, seatIds, key),
      () => {
        setSelection([]);
        setNotice(undefined);
      },
      seatIds,
    );
    const unknown = outcomeUnknown(result);
    if (!unknown) storage.setPendingHold(name, undefined);
    setRetryPending(unknown && result.ok === false && result.kind !== 'error');
  }

  async function confirm(holdId: string) {
    if (api === undefined) return;
    const pending = storage.pendingConfirm(name);
    const key = pending?.holdId === holdId ? pending.key : crypto.randomUUID();
    storage.setPendingConfirm(name, { holdId, key });
    const result = await run(
      () => api.confirmHold(holdId, key),
      (booking) => {
        endedHere.current.add(holdId);
        setNotice({
          kind: 'info',
          render: (l) =>
            text(l, messages[l].hold.confirmed, { seats: seatList(l, booking.seatIds) }),
        });
      },
    );
    if (!outcomeUnknown(result)) storage.setPendingConfirm(name, undefined);
    if (!result.ok && result.kind === 'error') endedHere.current.add(holdId);
  }

  async function cancel(holdId: string) {
    if (api === undefined) return;
    await run(
      () => api.cancelHold(holdId),
      () => {
        endedHere.current.add(holdId);
        setNotice({ kind: 'info', render: (l) => messages[l].hold.cancelled });
      },
    );
  }

  async function joinWaitlist(section: string, count: number) {
    if (api === undefined || event === undefined) return;
    await run(
      () => api.joinWaitlist(event.id, section, count),
      () => {
        setSelection([]);
        setNotice({
          kind: 'info',
          render: (l) => text(l, messages[l].waitlist.joined, { section }),
        });
      },
    );
  }

  async function leaveWaitlist(entryId: string) {
    if (api === undefined) return;
    await run(
      () => api.leaveWaitlist(entryId),
      () => setNotice({ kind: 'info', render: (l) => messages[l].waitlist.left }),
    );
  }

  function toggle(seatId: string) {
    if (selection.includes(seatId)) {
      setSelection(selection.filter((id) => id !== seatId));
      return;
    }
    if (selection.length >= MAX_SEATS_PER_HOLD) {
      setNotice({
        kind: 'info',
        render: (l) => text(l, messages[l].seats.maxReached, { max: MAX_SEATS_PER_HOLD }),
      });
      return;
    }
    setSelection([...selection, seatId]);
    const section = seatId.split('-')[0] ?? '';
    setCounts({
      ...counts,
      [section]: Math.min(6, selection.filter((id) => id.startsWith(`${section}-`)).length + 1),
    });
  }

  function chooseLocale(next: Locale) {
    storage.setLocale(next);
    setLocale(next);
  }

  function saveName(e: React.FormEvent) {
    e.preventDefault();
    const value = draft.trim();
    if (!userIdSchema.safeParse(value).success) return;
    storage.setName(value);
    setName(value);
  }

  if (!ready) return <p>{messages.en.app.loading}</p>;

  const t = messages[locale];
  const rateLimited =
    notice?.kind === 'error' &&
    notice.error.code === 'RATE_LIMITED' &&
    notice.at + (notice.error.details.retryAfterSeconds ?? 0) * 1000 > Date.now();
  const draftValid = userIdSchema.safeParse(draft.trim()).success;
  const start =
    event === undefined ? undefined : formatStart(locale, event.startsAt, event.timezone);

  return (
    <main dir={directionOf(locale)} lang={locale}>
      <div style={{ ...row, justifyContent: 'space-between' }}>
        <p style={{ margin: 0 }}>{t.app.title}</p>
        <div style={row} role="group" aria-label={t.app.language}>
          {LOCALES.map((l) => (
            <button
              key={l}
              type="button"
              lang={l}
              aria-pressed={l === locale}
              onClick={() => chooseLocale(l)}
            >
              {messages[l].app.languageName}
            </button>
          ))}
        </div>
      </div>

      {event === undefined || start === undefined ? (
        <p role="alert" style={noticeLook.error}>
          {t.event.loadFailed}
        </p>
      ) : (
        <>
          <h1 style={{ marginBottom: 0 }}>{event.name}</h1>
          <p>{text(locale, t.event.startsAt, { ...start, timezone: event.timezone })}</p>
        </>
      )}

      <form onSubmit={saveName} style={{ ...box, ...row }}>
        <label htmlFor="name">{t.name.label}</label>
        <input
          id="name"
          value={draft}
          maxLength={USER_ID_MAX_LENGTH * 2}
          onChange={(e) => setDraft(e.target.value)}
          aria-invalid={draft !== '' && !draftValid}
        />
        <button type="submit" disabled={!draftValid || draft.trim() === name}>
          {name === '' ? t.name.save : t.name.change}
        </button>
        {name !== '' && <span>{text(locale, t.name.signedInAs, { name })}</span>}
        {draft !== '' && !draftValid && (
          <span role="alert">{text(locale, t.name.invalid, { max: USER_ID_MAX_LENGTH })}</span>
        )}
      </form>

      {name === '' && <p style={noticeLook.info}>{t.name.required}</p>}

      {event !== undefined && name !== '' && (
        <>
          {notice !== undefined && (
            <NoticeBox
              locale={locale}
              notice={notice}
              seats={seats ?? []}
              busy={busy}
              onHold={(ids) => void hold(ids)}
              onJoinWaitlist={(section, count) => void joinWaitlist(section, count)}
            />
          )}

          {me?.activeHold != null && (
            <HoldPanel
              locale={locale}
              hold={me.activeHold}
              busy={busy}
              onConfirm={() => void confirm(me.activeHold?.holdId ?? '')}
              onCancel={() => void cancel(me.activeHold?.holdId ?? '')}
            />
          )}

          <div style={{ ...box, ...row }}>
            <span>
              {selection.length === 0
                ? text(locale, t.seats.selectHint, { max: MAX_SEATS_PER_HOLD })
                : text(
                    locale,
                    t.seats.selection,
                    { count: selection.length, seats: seatList(locale, selection) },
                    selection.length,
                  )}
            </span>
            <button
              type="button"
              disabled={selection.length === 0 || busy || rateLimited}
              onClick={() => void hold(selection)}
            >
              {busy ? t.seats.holding : t.seats.hold}
            </button>
            <button
              type="button"
              disabled={selection.length === 0 || busy}
              onClick={() => setSelection([])}
            >
              {t.seats.clear}
            </button>
            {retryPending && <span role="status">{t.seats.retryPending}</span>}
          </div>

          {live === 'reconnecting' && (
            <p role="status" style={noticeLook.info}>
              {t.live.reconnecting}
            </p>
          )}
          {seatsFailed && <p role="status">{t.seats.loadFailed}</p>}
          {seats === undefined ? (
            <p>{t.app.loading}</p>
          ) : (
            <SeatMap
              locale={locale}
              event={event}
              seats={seats}
              selection={selection}
              onToggle={toggle}
            />
          )}

          <WaitlistPanel
            locale={locale}
            sections={event.sections}
            entries={me?.waitlist ?? []}
            counts={counts}
            busy={busy}
            onCount={(section, count) => setCounts({ ...counts, [section]: count })}
            onJoin={(section, count) => void joinWaitlist(section, count)}
            onLeave={(entryId) => void leaveWaitlist(entryId)}
          />

          <BookingsList locale={locale} bookings={me?.bookings ?? []} />
        </>
      )}
    </main>
  );
}
