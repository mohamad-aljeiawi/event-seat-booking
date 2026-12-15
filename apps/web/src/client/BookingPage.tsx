'use client';

import { TicketIcon, UserRoundPenIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  MAX_SEATS_PER_HOLD,
  userIdSchema,
  type Event,
  type LiveSeatChange,
  type MeResponse,
  type Seat,
} from '@app/contracts';
import { directionOf, messages, seatList, type Locale } from '@app/i18n';

import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';

import { ActionBar } from './ActionBar.tsx';
import { createApi, outcomeUnknown, type Api, type ApiResult } from './api.ts';
import { BookingsList } from './BookingsList.tsx';
import { applySeatChanges, subscribeToSeatChanges, type LiveStatus } from './live.ts';
import { NameForm } from './NameForm.tsx';
import { NoticeBox, stillTrue, type Notice, type NoticePlace } from './NoticeBox.tsx';
import { OfferBanner } from './OfferBanner.tsx';
import { ConnectionIndicator, PageHeader } from './PageHeader.tsx';
import { SeatMap, SeatMapSkeleton } from './SeatMap.tsx';
import { storage } from './storage.ts';
import { text } from './text.ts';
import { WaitlistPanel } from './WaitlistPanel.tsx';

interface Props {
  /** Undefined when the Next.js server could not load it. */
  event: Event | undefined;
  apiUrl: string;
}

/** How long after a failed read of the seat map the page reads it again. */
const READ_RETRY_MS = 2000;

/** How long an info notice shows before it fades, and how long the fade takes. */
const INFO_MS = 5000;
const FADE_MS = 500;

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
  const [fading, setFading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retryPending, setRetryPending] = useState(false);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [nameOpen, setNameOpen] = useState(false);
  const [ticketsOpen, setTicketsOpen] = useState(false);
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
        place: 'hold',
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

  // A notice about a state that ended goes: an offer replaces "You joined the waitlist".
  useEffect(() => {
    if (me !== undefined) setNotice((n) => (n !== undefined && !stillTrue(n, me) ? undefined : n));
  }, [me]);

  // An info notice fades after a few seconds; an error stays until the next action.
  useEffect(() => {
    setFading(false);
    if (notice?.kind !== 'info') return;
    const fade = setTimeout(() => setFading(true), INFO_MS);
    const end = setTimeout(
      () => setNotice((n) => (n === notice ? undefined : n)),
      INFO_MS + FADE_MS,
    );
    return () => {
      clearTimeout(fade);
      clearTimeout(end);
    };
  }, [notice]);

  async function run<T>(
    action: () => Promise<ApiResult<T>>,
    onOk: (data: T) => void,
    place: NoticePlace,
    requested?: string[],
    section?: string,
  ) {
    setBusy(true);
    setNotice(undefined);
    const result = await action();
    setBusy(false);
    if (result.ok) onOk(result.data);
    else if (result.kind === 'network') setNotice({ place, kind: 'network' });
    else
      setNotice({
        place,
        ...(section !== undefined && { section }),
        kind: 'error',
        error: result.error,
        requested: requested ?? [],
        at: Date.now(),
      });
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
      'bar',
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
          place: 'hold',
          kind: 'info',
          render: (l) =>
            text(l, messages[l].hold.confirmed, { seats: seatList(l, booking.seatIds) }),
        });
      },
      'hold',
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
        setNotice({ place: 'hold', kind: 'info', render: (l) => messages[l].hold.cancelled });
      },
      'hold',
    );
  }

  async function joinWaitlist(section: string, count: number) {
    if (api === undefined || event === undefined) return;
    await run(
      () => api.joinWaitlist(event.id, section, count),
      () => {
        setSelection([]);
        setNotice({
          place: 'bar',
          kind: 'info',
          render: (l) => text(l, messages[l].waitlist.joined, { section }),
          lasts: (m) => m.waitlist.some((e) => e.status === 'waiting' && e.section === section),
        });
      },
      'bar',
      undefined,
      section,
    );
  }

  async function leaveWaitlist(entryId: string) {
    if (api === undefined) return;
    await run(
      () => api.leaveWaitlist(entryId),
      () => setNotice({ place: 'tickets', kind: 'info', render: (l) => messages[l].waitlist.left }),
      'tickets',
    );
  }

  function toggle(seatId: string) {
    if (selection.includes(seatId)) {
      setSelection(selection.filter((id) => id !== seatId));
      return;
    }
    if (selection.length >= MAX_SEATS_PER_HOLD) {
      setNotice({
        place: 'bar',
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
    setNameOpen(false);
  }

  if (!ready)
    return (
      <p className="grid min-h-dvh place-items-center text-muted-foreground">
        {messages.en.app.loading}
      </p>
    );

  const t = messages[locale];
  const dir = directionOf(locale);
  const rateLimited =
    notice?.kind === 'error' &&
    notice.error.code === 'RATE_LIMITED' &&
    notice.at + (notice.error.details.retryAfterSeconds ?? 0) * 1000 > Date.now();
  const activeHold = me?.activeHold ?? null;
  const offer = activeHold?.fromWaitlist === true ? activeHold : null;

  const noticeAt = (...places: NoticePlace[]) =>
    notice !== undefined && places.includes(notice.place) ? (
      <NoticeBox
        locale={locale}
        notice={notice}
        seats={seats ?? []}
        busy={busy}
        fading={fading}
        onHold={(ids) => void hold(ids)}
        onJoinWaitlist={(section, count) => void joinWaitlist(section, count)}
      />
    ) : null;

  const tickets = (
    <div className="space-y-4">
      <BookingsList locale={locale} bookings={me?.bookings} />
      <WaitlistPanel
        locale={locale}
        entries={me?.waitlist}
        busy={busy}
        notice={noticeAt('tickets')}
        onLeave={(entryId) => void leaveWaitlist(entryId)}
      />
    </div>
  );

  return (
    <div dir={dir} lang={locale} className="flex min-h-dvh flex-col">
      <PageHeader locale={locale} event={event} onLocale={chooseLocale}>
        {name !== '' && (
          <>
            {event !== undefined && <ConnectionIndicator locale={locale} status={live} />}
            <div className="flex items-center gap-1 text-sm">
              <span className="max-w-56 truncate" title={name}>
                {text(locale, t.name.signedInAs, { name })}
              </span>
              <Dialog
                open={nameOpen}
                onOpenChange={(open) => {
                  if (open) setDraft(name);
                  setNameOpen(open);
                }}
              >
                <DialogTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t.name.changeTitle}
                    title={t.name.changeTitle}
                  >
                    <UserRoundPenIcon aria-hidden />
                  </Button>
                </DialogTrigger>
                <DialogContent closeLabel={t.app.close}>
                  <DialogHeader>
                    <DialogTitle>{t.name.changeTitle}</DialogTitle>
                  </DialogHeader>
                  <NameForm
                    locale={locale}
                    name={name}
                    draft={draft}
                    onDraft={setDraft}
                    onSubmit={saveName}
                  />
                </DialogContent>
              </Dialog>
            </div>
            {event !== undefined && (
              <Sheet open={ticketsOpen} onOpenChange={setTicketsOpen}>
                <SheetTrigger asChild>
                  <Button type="button" variant="outline" className="xl:hidden">
                    <TicketIcon aria-hidden />
                    {t.tickets.title}
                  </Button>
                </SheetTrigger>
                <SheetContent
                  side={dir === 'rtl' ? 'left' : 'right'}
                  closeLabel={t.app.close}
                  className="w-[22rem] max-w-[90vw]"
                >
                  <SheetHeader>
                    <SheetTitle>{t.tickets.title}</SheetTitle>
                  </SheetHeader>
                  <div className="overflow-y-auto px-4 pb-4">{tickets}</div>
                </SheetContent>
              </Sheet>
            )}
          </>
        )}
      </PageHeader>

      <main className="mx-auto w-full max-w-[96rem] flex-1 space-y-4 px-4 py-6 sm:px-6">
        {event === undefined && (
          <Alert variant="destructive" className="border-destructive/30 bg-destructive/5">
            <AlertDescription className="text-destructive">{t.event.loadFailed}</AlertDescription>
          </Alert>
        )}

        {name === '' ? (
          <Card className="mx-auto mt-6 w-full max-w-sm">
            <CardHeader>
              <CardTitle>
                <h2 className="text-lg">{t.name.label}</h2>
              </CardTitle>
              <CardDescription>{t.name.required}</CardDescription>
            </CardHeader>
            <CardContent>
              <NameForm
                locale={locale}
                name={name}
                draft={draft}
                onDraft={setDraft}
                onSubmit={saveName}
                hideLabel
              />
            </CardContent>
          </Card>
        ) : (
          event !== undefined && (
            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_18rem]">
              <div className="min-w-0 space-y-4">
                {offer !== null && (
                  <OfferBanner
                    locale={locale}
                    offer={offer}
                    busy={busy}
                    notice={noticeAt('hold')}
                    onConfirm={() => void confirm(offer.holdId)}
                    onCancel={() => void cancel(offer.holdId)}
                  />
                )}
                {seatsFailed && (
                  <p role="status" className="text-sm font-medium text-warning">
                    {t.seats.loadFailed}
                  </p>
                )}
                {seats === undefined ? (
                  <SeatMapSkeleton locale={locale} event={event} />
                ) : (
                  <SeatMap
                    locale={locale}
                    event={event}
                    seats={seats}
                    selection={selection}
                    counts={counts}
                    busy={busy}
                    onToggle={toggle}
                    onCount={(section, count) => setCounts({ ...counts, [section]: count })}
                    onJoin={(section, count) => void joinWaitlist(section, count)}
                  />
                )}
              </div>
              <aside
                aria-labelledby="tickets-title"
                className="hidden space-y-4 xl:sticky xl:top-4 xl:block"
              >
                <h2 id="tickets-title" className="text-lg font-semibold">
                  {t.tickets.title}
                </h2>
                {tickets}
              </aside>
            </div>
          )
        )}
      </main>

      {name !== '' && event !== undefined && (
        <ActionBar
          locale={locale}
          selection={selection}
          hold={offer === null ? activeHold : null}
          busy={busy}
          rateLimited={rateLimited}
          retryPending={retryPending}
          notice={offer === null ? noticeAt('bar', 'hold') : noticeAt('bar')}
          onHold={() => void hold(selection)}
          onClear={() => setSelection([])}
          onConfirm={() => void confirm(activeHold?.holdId ?? '')}
          onCancel={() => void cancel(activeHold?.holdId ?? '')}
        />
      )}
    </div>
  );
}
