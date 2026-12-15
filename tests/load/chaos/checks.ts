import { isDeepStrictEqual } from 'node:util';

import type { Seat } from '@app/contracts';
import { sql } from 'kysely';

import type { openDatabase } from '../../support/db.ts';
import type { Exchange } from './client.ts';
import { statusLabel } from './client.ts';
import type { World } from './world.ts';

type Db = ReturnType<typeof openDatabase>;

export const CHECKS = [
  ['C1', 'No seat is ever in two live claims (bookings or active holds)', true],
  ['C2', 'Every booking came from a hold its owner confirmed before the hold’s expiry', true],
  ['C3', 'No user ever has two active holds at once', true],
  ['C4', 'No user holds seats and waits on the waitlist at the same time', true],
  ['C5', 'No waitlist entry gets more than one offer; no released seat goes to two entries', true],
  [
    'C6',
    'No seat is left stuck: after settling, every seat is free, held by a live hold, or booked',
    true,
  ],
  [
    'C7',
    'The rate limit is never exceeded: no user has more than 10 accepted hold requests in any 60 s',
    true,
  ],
  [
    'C8',
    'A retry with the same Idempotency-Key never creates a second hold or booking, and returns the same response',
    true,
  ],
  ['C9', 'Nobody can confirm or cancel someone else’s hold or waitlist entry', true],
  ['C10', 'Zero 5xx responses and zero unexpected error codes', true],
  [
    'X1',
    'Every success response agrees with the database; a hold ends one way only; holds last exactly 10 minutes (R4)',
    false,
  ],
  ['X2', 'What a person reads agrees with what they just did, through either API instance', false],
  [
    'X3',
    'Offers match their entry, and after settling no waiting entry fits its section’s free seats (R7)',
    false,
  ],
] as const;

export type CheckId = (typeof CHECKS)[number][0];

export interface CheckResult {
  id: CheckId;
  title: string;
  required: boolean;
  failures: string[];
  notes: string[];
}

/** Two timestamps closer than this are the same moment: each is its transaction's start. */
const TOLERANCE_MS = 1000;

export class Checks {
  readonly results = new Map<CheckId, CheckResult>();
  private readonly seen = new Set<string>();

  constructor() {
    for (const [id, title, required] of CHECKS)
      this.results.set(id, { id, title, required, failures: [], notes: [] });
  }

  fail(id: CheckId, evidence: string): void {
    const key = `${id} ${evidence}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    (this.results.get(id) as CheckResult).failures.push(evidence);
  }

  note(id: CheckId, text: string): void {
    (this.results.get(id) as CheckResult).notes.push(text);
  }

  failed(): CheckResult[] {
    return [...this.results.values()].filter((r) => r.failures.length > 0);
  }
}

// ── during the run ─────────────────────────────────────────────────────────────────────────────

const LIVE = sql`(h.status = 'CONFIRMED' or (h.status = 'ACTIVE' and h.expires_at > now()))`;

/** The rules that must hold at every instant, read from one database snapshot each. */
export async function snapshot(db: Db, checks: Checks, at: string): Promise<void> {
  const twoClaims = await sql<{ label: string; holds: string[] }>`
    select l.label, array_agg(h.id::text order by h.created_at) as holds
    from holds h cross join lateral unnest(h.seat_ids) as l(label)
    where ${LIVE}
    group by h.event_id, l.label having count(*) > 1`.execute(db);
  for (const r of twoClaims.rows)
    checks.fail('C1', `${at}: seat ${r.label} is claimed live by holds ${r.holds.join(', ')}`);

  const unowned = await sql<{
    hold_id: string;
    status: string;
    label: string;
    owner: string | null;
  }>`
    select h.id::text as hold_id, h.status::text as status, l.label, hs.hold_id::text as owner
    from holds h cross join lateral unnest(h.seat_ids) as l(label)
    join seats s on s.event_id = h.event_id and s.label = l.label
    left join hold_seats hs on hs.seat_id = s.id
    where ${LIVE} and hs.hold_id is distinct from h.id`.execute(db);
  for (const r of unowned.rows)
    checks.fail(
      'C1',
      `${at}: ${r.status} hold ${r.hold_id} counts ${r.label} as its own, but the seat's claim is ${r.owner ?? 'nobody'}'s`,
    );

  const twoHolds = await sql<{ user_id: string; holds: string[] }>`
    select h.user_id, array_agg(h.id::text) as holds from holds h
    where h.status = 'ACTIVE' and h.expires_at > now()
    group by h.event_id, h.user_id having count(*) > 1`.execute(db);
  for (const r of twoHolds.rows)
    checks.fail('C3', `${at}: ${r.user_id} has active holds ${r.holds.join(', ')}`);

  const holdAndWait = await sql<{ user_id: string; hold_id: string; entry_id: string }>`
    select h.user_id, h.id::text as hold_id, w.id::text as entry_id from holds h
    join waitlist_entries w
      on w.event_id = h.event_id and w.user_id = h.user_id and w.status = 'WAITING'
    where h.status = 'ACTIVE' and h.expires_at > now()`.execute(db);
  for (const r of holdAndWait.rows)
    checks.fail('C4', `${at}: ${r.user_id} holds ${r.hold_id} and waits in entry ${r.entry_id}`);

  const offers = await sql<{ entry_id: string; offers: string[] }>`
    select waitlist_entry_id::text as entry_id, array_agg(id::text) as offers from holds
    where waitlist_entry_id is not null group by 1 having count(*) > 1`.execute(db);
  for (const r of offers.rows)
    checks.fail('C5', `${at}: entry ${r.entry_id} got offers ${r.offers.join(', ')}`);
}

// ── settling ───────────────────────────────────────────────────────────────────────────────────

interface Pending {
  releasing: number;
  overdue: number;
}

async function pending(db: Db): Promise<Pending> {
  const { rows } = await sql<Pending>`
    select
      (select count(*)::int from hold_seats hs
        join seats s on s.id = hs.seat_id
        join holds h on h.id = hs.hold_id
        where not ${LIVE}
          and exists (select 1 from waitlist_entries w
            where w.event_id = s.event_id and w.section = s.section and w.status = 'WAITING')
      ) as releasing,
      (select count(*)::int from holds where status = 'ACTIVE' and expires_at < now() - interval '5 seconds') as overdue`.execute(
    db,
  );
  return rows[0] as Pending;
}

/**
 * Waits until the workers have handled every ended hold: no seat of an ended hold still kept for a
 * queue, no hold past its expiry still active. Returns how long it took, or null on timeout.
 */
export async function settle(db: Db, timeoutMs: number): Promise<number | null> {
  const start = Date.now();
  // A release seen at the last moment may still be on its way to a worker.
  await new Promise((r) => setTimeout(r, 2000));
  for (;;) {
    const p = await pending(db);
    if (p.releasing === 0 && p.overdue === 0) return Date.now() - start;
    if (Date.now() - start > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

// ── at the end ─────────────────────────────────────────────────────────────────────────────────

interface HoldRow {
  id: string;
  user_id: string;
  status: string;
  created_at: Date;
  expires_at: Date;
  ended_at: Date | null;
  waitlist_entry_id: string | null;
  seat_ids: string[];
}
interface BookingRow {
  id: string;
  hold_id: string;
  created_at: Date;
}
interface EntryRow {
  id: string;
  user_id: string;
  section: string;
  seat_count: number;
  status: string;
  joined_at: Date;
}
interface ClaimRow {
  label: string;
  section: string;
  hold_id: string;
}
interface IdempotencyRow {
  user_id: string;
  key: string;
  response_status: number | null;
  response_body: string | null;
}

export interface EndState {
  dbNow: number;
  holds: HoldRow[];
  bookings: BookingRow[];
  entries: EntryRow[];
  claims: ClaimRow[];
  idempotency: IdempotencyRow[];
}

export async function readEndState(db: Db): Promise<EndState> {
  const [now, holds, bookings, entries, claims, idempotency] = await Promise.all([
    sql<{ now: Date }>`select now() as now`.execute(db),
    sql<HoldRow>`select id::text, user_id, status::text, created_at, expires_at, ended_at,
      waitlist_entry_id::text, seat_ids from holds`.execute(db),
    sql<BookingRow>`select id::text, hold_id::text, created_at from bookings`.execute(db),
    sql<EntryRow>`select id::text, user_id, section, seat_count, status::text, joined_at
      from waitlist_entries`.execute(db),
    sql<ClaimRow>`select s.label, s.section, hs.hold_id::text from hold_seats hs
      join seats s on s.id = hs.seat_id`.execute(db),
    sql<IdempotencyRow>`select user_id, key, response_status, response_body::text
      from idempotency_records`.execute(db),
  ]);
  return {
    dbNow: (now.rows[0] as { now: Date }).now.getTime(),
    holds: holds.rows,
    bookings: bookings.rows,
    entries: entries.rows,
    claims: claims.rows,
    idempotency: idempotency.rows,
  };
}

const iso = (t: number): string => (Number.isFinite(t) ? new Date(t).toISOString() : '∞');

/** When a hold had its seats: from its creation until it was confirmed for good, ended or expired. */
function span(h: HoldRow): [number, number] {
  const start = h.created_at.getTime();
  if (h.status === 'CONFIRMED') return [start, Infinity];
  const expiry = h.expires_at.getTime();
  if (h.status === 'ACTIVE') return [start, expiry];
  return [start, Math.min(h.ended_at?.getTime() ?? expiry, expiry)];
}

function overlap(a: [number, number], b: [number, number]): number {
  return Math.min(a[1], b[1]) - Math.max(a[0], b[0]);
}

interface FinalInput {
  world: World;
  log: readonly Exchange[];
  end: EndState;
  /** The seat map an outsider sees after settling. */
  map: readonly Seat[];
  settledInMs: number | null;
  users: ReadonlySet<string>;
}

export function finalChecks(checks: Checks, input: FinalInput): void {
  const { end } = input;
  const holdsById = new Map(end.holds.map((h) => [h.id, h]));
  const entriesById = new Map(end.entries.map((e) => [e.id, e]));
  const bookingsByHold = new Map<string, BookingRow[]>();
  for (const b of end.bookings)
    bookingsByHold.set(b.hold_id, [...(bookingsByHold.get(b.hold_id) ?? []), b]);
  // What the server really answered, the answers lost on the way back included.
  const truth: Exchange[] = input.log.map((e) =>
    e.lost
      ? {
          ...e,
          outcome: 'response',
          status: e.lost.status,
          code: e.lost.code,
          text: e.lost.text,
          json: e.lost.json,
        }
      : e,
  );
  const responses = truth.filter((e) => e.outcome === 'response');
  const truthInput = { ...input, log: truth };

  historyOfSeats(checks, end);
  bookingsCameFromOwnersInTime(checks, truthInput, holdsById, bookingsByHold);
  oneHoldPerUser(checks, end);
  holdOrWait(checks, end);
  offers(checks, end, entriesById);
  nothingStuck(checks, input, holdsById);
  rateLimit(checks, truth);
  idempotency(checks, truth, end);
  othersThings(checks, truthInput, holdsById, entriesById);
  contract(checks, input.log);
  responsesAgree(checks, responses, end, holdsById, entriesById);
  for (const a of input.world.anomalies) checks.fail(a.check as CheckId, `${a.person}: ${a.text}`);
}

/** C1 over the whole history, and C5 for offers: no two holds had one seat at the same time. */
function historyOfSeats(checks: Checks, end: EndState): void {
  const bySeat = new Map<string, HoldRow[]>();
  for (const h of end.holds)
    for (const s of h.seat_ids) bySeat.set(s, [...(bySeat.get(s) ?? []), h]);
  let near = 0;
  for (const [seat, holds] of bySeat)
    for (let i = 0; i < holds.length; i++)
      for (let j = i + 1; j < holds.length; j++) {
        const a = holds[i] as HoldRow;
        const b = holds[j] as HoldRow;
        const o = overlap(span(a), span(b));
        if (o <= 0) continue;
        if (o <= TOLERANCE_MS) {
          near++;
          continue;
        }
        const text = `seat ${seat}: hold ${a.id} (${a.user_id}, ${a.status}, ${iso(span(a)[0])} → ${iso(span(a)[1])}) and hold ${b.id} (${b.user_id}, ${b.status}, ${iso(span(b)[0])} → ${iso(span(b)[1])}) overlap by ${Number.isFinite(o) ? `${(o / 1000).toFixed(1)} s` : 'for good'}`;
        checks.fail('C1', text);
        if (a.waitlist_entry_id && b.waitlist_entry_id)
          checks.fail('C5', `two offers share ${text}`);
      }
  if (near > 0)
    checks.note(
      'C1',
      `${near} pair(s) of holds on one seat overlap by under ${TOLERANCE_MS} ms: each time is its transaction's start, so a hold that waited for a lock can start before the cancel it waited for. Not counted as a failure; the snapshots and hold_seats are the exact check.`,
    );
}

function bookingsCameFromOwnersInTime(
  checks: Checks,
  input: FinalInput,
  holdsById: Map<string, HoldRow>,
  bookingsByHold: Map<string, BookingRow[]>,
): void {
  const confirmsByHold = new Map<string, Exchange[]>();
  for (const e of input.log)
    if (e.endpoint === 'POST /holds/:id/confirm') {
      const holdId = e.path.split('/')[2] as string;
      confirmsByHold.set(holdId, [...(confirmsByHold.get(holdId) ?? []), e]);
    }
  for (const [holdId, bookings] of bookingsByHold) {
    const h = holdsById.get(holdId);
    if (!h) {
      checks.fail(
        'C2',
        `booking ${bookings[0]?.id} points at hold ${holdId}, which does not exist`,
      );
      continue;
    }
    if (bookings.length > 1)
      checks.fail(
        'C2',
        `hold ${holdId} has ${bookings.length} bookings: ${bookings.map((b) => b.id).join(', ')}`,
      );
    for (const b of bookings) {
      if (h.status !== 'CONFIRMED')
        checks.fail('C2', `booking ${b.id}'s hold ${h.id} is ${h.status}`);
      if (b.created_at > h.expires_at)
        checks.fail(
          'C2',
          `booking ${b.id} was made at ${b.created_at.toISOString()}, after hold ${h.id} expired at ${h.expires_at.toISOString()}`,
        );
      if (h.ended_at && h.ended_at > h.expires_at)
        checks.fail(
          'C2',
          `hold ${h.id} was confirmed at ${h.ended_at.toISOString()}, after its expiry at ${h.expires_at.toISOString()}`,
        );
      if (!input.users.has(h.user_id)) continue;
      const fromOwner = (confirmsByHold.get(h.id) ?? []).filter((e) => e.userId === h.user_id);
      if (fromOwner.length === 0)
        checks.fail(
          'C2',
          `booking ${b.id} of ${h.user_id}: its owner never sent a confirm for hold ${h.id}`,
        );
    }
  }
}

/** C3 over the whole history: a user's holds never live at the same time. */
function oneHoldPerUser(checks: Checks, end: EndState): void {
  const byUser = new Map<string, HoldRow[]>();
  for (const h of end.holds) byUser.set(h.user_id, [...(byUser.get(h.user_id) ?? []), h]);
  let near = 0;
  for (const [user, holds] of byUser) {
    const live = holds.map((h) => ({ h, s: span(h) }));
    for (let i = 0; i < live.length; i++)
      for (let j = i + 1; j < live.length; j++) {
        const a = live[i] as { h: HoldRow; s: [number, number] };
        const b = live[j] as { h: HoldRow; s: [number, number] };
        // A confirmed hold is a booking from its confirm on, not an active hold.
        const sa: [number, number] =
          a.h.status === 'CONFIRMED' ? [a.s[0], a.h.ended_at?.getTime() ?? a.s[0]] : a.s;
        const sb: [number, number] =
          b.h.status === 'CONFIRMED' ? [b.s[0], b.h.ended_at?.getTime() ?? b.s[0]] : b.s;
        const o = overlap(sa, sb);
        if (o <= 0) continue;
        if (o <= TOLERANCE_MS) near++;
        else
          checks.fail(
            'C3',
            `${user}: hold ${a.h.id} (${a.h.status}, ${iso(sa[0])} → ${iso(sa[1])}) and hold ${b.h.id} (${b.h.status}, ${iso(sb[0])} → ${iso(sb[1])}) were active together for ${(o / 1000).toFixed(1)} s`,
          );
      }
  }
  if (near > 0)
    checks.note(
      'C3',
      `${near} pair(s) of one user's holds overlap by under ${TOLERANCE_MS} ms (transaction start times); not counted.`,
    );
}

/** C4 over the whole history: no hold was live while one of the user's entries waited. */
function holdOrWait(checks: Checks, end: EndState): void {
  const holdsByUser = new Map<string, HoldRow[]>();
  for (const h of end.holds) holdsByUser.set(h.user_id, [...(holdsByUser.get(h.user_id) ?? []), h]);
  const offerOf = new Map(
    end.holds.filter((h) => h.waitlist_entry_id).map((h) => [h.waitlist_entry_id, h]),
  );
  for (const w of end.entries) {
    const joined = w.joined_at.getTime();
    const offer = offerOf.get(w.id);
    const waitEnd =
      w.status === 'WAITING'
        ? end.dbNow
        : w.status === 'OFFERED'
          ? (offer?.created_at.getTime() ?? joined)
          : undefined;
    for (const h of holdsByUser.get(w.user_id) ?? []) {
      if (h.waitlist_entry_id === w.id) continue;
      const [start, stop] = span(h);
      const activeUntil = h.status === 'CONFIRMED' ? (h.ended_at?.getTime() ?? start) : stop;
      if (start < joined && joined < activeUntil - TOLERANCE_MS)
        checks.fail(
          'C4',
          `${w.user_id} joined the waitlist (entry ${w.id}, ${w.status}) at ${iso(joined)} while hold ${h.id} was active (${iso(start)} → ${iso(activeUntil)})`,
        );
      if (waitEnd !== undefined && start > joined + TOLERANCE_MS && start < waitEnd - TOLERANCE_MS)
        checks.fail(
          'C4',
          `${w.user_id} got hold ${h.id} at ${iso(start)} while entry ${w.id} waited (${iso(joined)} → ${w.status === 'WAITING' ? 'still waiting' : iso(waitEnd)})`,
        );
    }
  }
}

function offers(checks: Checks, end: EndState, entriesById: Map<string, EntryRow>): void {
  const offersByEntry = new Map<string, HoldRow[]>();
  for (const h of end.holds)
    if (h.waitlist_entry_id)
      offersByEntry.set(h.waitlist_entry_id, [
        ...(offersByEntry.get(h.waitlist_entry_id) ?? []),
        h,
      ]);
  for (const [entryId, list] of offersByEntry) {
    const entry = entriesById.get(entryId);
    if (list.length > 1)
      checks.fail(
        'C5',
        `entry ${entryId} got ${list.length} offers: ${list.map((h) => h.id).join(', ')}`,
      );
    if (!entry) continue;
    if (entry.status !== 'OFFERED')
      checks.fail('C5', `entry ${entryId} has offer ${list[0]?.id} but is ${entry.status}`);
    for (const h of list) {
      if (h.user_id !== entry.user_id)
        checks.fail(
          'C5',
          `offer ${h.id} for entry ${entryId} of ${entry.user_id} went to ${h.user_id}`,
        );
      const wrong = h.seat_ids.filter((s) => !s.startsWith(`${entry.section}-`));
      if (h.seat_ids.length !== entry.seat_count || wrong.length > 0)
        checks.fail(
          'X3',
          `entry ${entryId} asked for ${entry.seat_count} in ${entry.section}; offer ${h.id} has ${h.seat_ids.join(', ')}`,
        );
    }
  }
  for (const w of end.entries)
    if (w.status === 'OFFERED' && !offersByEntry.has(w.id))
      checks.fail(
        'C5',
        `entry ${w.id} of ${w.user_id} is OFFERED but no offer hold exists: it left the queue with nothing`,
      );
}

function nothingStuck(checks: Checks, input: FinalInput, holdsById: Map<string, HoldRow>): void {
  const { end, map } = input;
  if (input.settledInMs === null)
    checks.fail('C6', 'the workers did not settle within the timeout (see the stuck seats below)');
  const now = end.dbNow;
  const queued = new Set(end.entries.filter((w) => w.status === 'WAITING').map((w) => w.section));
  const claimOf = new Map(end.claims.map((c) => [c.label, c]));
  const liveOf = (h: HoldRow | undefined): 'booked' | 'held' | null =>
    !h
      ? null
      : h.status === 'CONFIRMED'
        ? 'booked'
        : h.status === 'ACTIVE' && h.expires_at.getTime() > now
          ? 'held'
          : null;

  // A hold that ended in the last moments may still be on its way to a worker.
  const endedLongAgo = (h: HoldRow | undefined): boolean =>
    h !== undefined && span(h)[1] < now - 30_000;
  // The map and the rows are read a few ms apart: a hold expiring in between reads either way.
  const expiringNow = (h: HoldRow | undefined): boolean =>
    h !== undefined && Math.abs(h.expires_at.getTime() - now) < 5000;

  for (const c of end.claims) {
    const h = holdsById.get(c.hold_id);
    if (liveOf(h) === null && queued.has(c.section) && endedLongAgo(h))
      checks.fail(
        'C6',
        `seat ${c.label} is still kept by ended hold ${c.hold_id} (${h?.status}, expired ${h?.expires_at.toISOString()}), and section ${c.section} has a queue: neither offered nor back on sale`,
      );
  }
  for (const h of end.holds)
    if (h.status === 'ACTIVE' && h.expires_at.getTime() < now - 30_000)
      checks.fail(
        'C6',
        `hold ${h.id} expired at ${h.expires_at.toISOString()} and is still ACTIVE: its expiry never ran`,
      );

  let skipped = 0;
  for (const seat of map) {
    const claim = claimOf.get(seat.seatId);
    const hold = claim ? holdsById.get(claim.hold_id) : undefined;
    if (expiringNow(hold)) {
      skipped++;
      continue;
    }
    const live = liveOf(hold);
    const expected = live ?? (claim && queued.has(seat.section) ? 'held' : 'free');
    if (seat.status !== expected)
      checks.fail(
        'C6',
        `the map shows ${seat.seatId} ${seat.status}; the database says ${expected}${claim ? ` (hold ${claim.hold_id})` : ''}`,
      );
  }

  if (skipped > 0)
    checks.note(
      'C6',
      `${skipped} seat(s) not compared with the map: their hold expires within 5 s of the final read`,
    );

  const free = new Map<string, number>();
  for (const s of map) if (s.status === 'free') free.set(s.section, (free.get(s.section) ?? 0) + 1);
  for (const w of end.entries)
    if (w.status === 'WAITING' && w.seat_count <= (free.get(w.section) ?? 0))
      checks.fail(
        'X3',
        `entry ${w.id} of ${w.user_id} still waits for ${w.seat_count} in ${w.section}, which has ${free.get(w.section)} free seats`,
      );
}

/**
 * C7, from the client's own log. The server counts a request at some moment between its send and
 * its answer, so a user broke the limit for certain when 11 accepted requests fit, send to answer,
 * in under 60 s. A replay (same key, same request) is not a new request (ASSUMPTIONS 3.2).
 */
function rateLimit(checks: Checks, log: readonly Exchange[]): void {
  const byUser = new Map<string, Exchange[]>();
  for (const e of log)
    if (e.endpoint === 'POST /events/:id/holds' && e.userId !== null)
      byUser.set(e.userId, [...(byUser.get(e.userId) ?? []), e]);
  let worst = { user: '', count: 0 };
  let limited = 0;
  for (const [user, list] of byUser) {
    const counted: { from: number; to: number; seq: number[] }[] = [];
    const keyed = new Map<string, Exchange[]>();
    for (const e of list) {
      if (e.status === 429) limited++;
      if (e.key !== undefined && e.status !== 422)
        keyed.set(e.key, [...(keyed.get(e.key) ?? []), e]);
      else if (e.outcome === 'response' && e.status !== 429)
        counted.push({ from: e.sentAt, to: e.receivedAt as number, seq: [e.seq] });
    }
    for (const group of keyed.values()) {
      const accepted = group.filter((e) => e.outcome === 'response' && e.status !== 429);
      if (accepted.length === 0) continue;
      counted.push({
        from: Math.min(...group.map((e) => e.sentAt)),
        to: Math.max(...accepted.map((e) => e.receivedAt as number)),
        seq: accepted.map((e) => e.seq),
      });
    }
    counted.sort((a, b) => a.from - b.from);
    for (let i = 0; i < counted.length; i++) {
      const start = (counted[i] as { from: number }).from;
      const inside = counted.filter((c) => c.from >= start && c.to < start + 60_000 - 250);
      if (inside.length > worst.count) worst = { user, count: inside.length };
      if (inside.length > 10) {
        checks.fail(
          'C7',
          `${user}: ${inside.length} hold requests accepted between ${iso(start)} and ${iso(Math.max(...inside.map((c) => c.to)))} (requests ${inside.flatMap((c) => c.seq).join(', ')})`,
        );
        break;
      }
    }
  }
  checks.note(
    'C7',
    `most accepted hold requests one user had inside 60 s, for certain: ${worst.count} (${worst.user}); ${limited} requests got 429`,
  );
}

function requestId(e: Exchange): string {
  return `${e.method} ${e.path} ${e.body ?? ''}`;
}

/** Answers a key's first response is replayed as: not a 429, 422 or 5xx (ASSUMPTIONS 3.2). */
const stored = (e: Exchange): boolean =>
  e.outcome === 'response' && e.status !== 429 && e.status !== 422 && (e.status as number) < 500;

function idempotency(checks: Checks, log: readonly Exchange[], end: EndState): void {
  const groups = new Map<string, Exchange[]>();
  for (const e of log)
    if (
      e.key !== undefined &&
      e.userId !== null &&
      (e.endpoint === 'POST /events/:id/holds' || e.endpoint === 'POST /holds/:id/confirm')
    )
      groups.set(`${e.userId}\u0000${e.key}`, [
        ...(groups.get(`${e.userId}\u0000${e.key}`) ?? []),
        e,
      ]);
  const records = new Map(end.idempotency.map((r) => [`${r.user_id}\u0000${r.key}`, r]));
  let replays = 0;
  let textDiffers = 0;
  for (const [id, group] of groups) {
    const [user, key] = id.split('\u0000') as [string, string];
    const answered = group.filter(stored).sort((a, b) => a.sentAt - b.sentAt);
    const requests = new Set(answered.map(requestId));
    if (requests.size > 1)
      checks.fail(
        'C8',
        `${user}, key ${key}: ${requests.size} different requests were each processed: ${[...requests].join(' | ')}`,
      );
    const first = answered[0];
    if (!first) continue;
    for (const e of answered.slice(1)) {
      if (requestId(e) !== requestId(first)) continue;
      replays++;
      if (e.status !== first.status || e.text !== first.text)
        checks.fail(
          'C8',
          `${user}, key ${key}: request ${first.seq} got ${statusLabel(first)} ${first.text}, its retry ${e.seq} got ${statusLabel(e)} ${e.text}`,
        );
    }
    const holdIds = new Set(
      answered.filter((e) => e.status === 201).map((e) => (e.json as { holdId: string }).holdId),
    );
    const bookingIds = new Set(
      answered
        .filter((e) => e.status === 200)
        .map((e) => (e.json as { bookingId: string }).bookingId),
    );
    if (holdIds.size > 1)
      checks.fail('C8', `${user}, key ${key}: one key, holds ${[...holdIds].join(', ')}`);
    if (bookingIds.size > 1)
      checks.fail('C8', `${user}, key ${key}: one key, bookings ${[...bookingIds].join(', ')}`);
    const record = records.get(id);
    if (!record || record.response_status === null) continue;
    for (const e of answered) {
      if (
        e.status !== record.response_status ||
        !isDeepStrictEqual(e.json, JSON.parse(record.response_body ?? 'null'))
      ) {
        // Before the record's request, a request with another body may have been answered freshly.
        if (requestId(e) !== requestId(first)) continue;
        checks.fail(
          'C8',
          `${user}, key ${key}: the stored first response is ${record.response_status} ${record.response_body}, request ${e.seq} got ${statusLabel(e)} ${e.text}`,
        );
      } else if (e.text !== record.response_body) textDiffers++;
    }
  }
  checks.note('C8', `${groups.size} keys sent, ${replays} retries answered with a stored response`);
  if (textDiffers > 0)
    checks.note(
      'C8',
      `${textDiffers} responses equal their stored record as JSON but not byte for byte`,
    );
}

function othersThings(
  checks: Checks,
  input: FinalInput,
  holdsById: Map<string, HoldRow>,
  entriesById: Map<string, EntryRow>,
): void {
  const bookingHold = new Map(input.end.bookings.map((b) => [b.id, b.hold_id]));
  for (const e of input.log) {
    if (e.expect?.check === 'C9' && e.outcome === 'response' && !meets(e))
      checks.fail(
        'C9',
        `${e.userId} sent ${e.method} ${e.path} (${e.expect.why}): got ${statusLabel(e)}, expected ${e.expect.allowed.join(' or ')}`,
      );
    if (e.outcome !== 'response' || e.userId === null || (e.status as number) >= 300) continue;
    let owner: string | undefined;
    if (e.endpoint === 'POST /events/:id/holds')
      owner = holdsById.get((e.json as { holdId: string }).holdId)?.user_id;
    else if (e.endpoint === 'POST /holds/:id/confirm')
      owner = holdsById.get(
        bookingHold.get((e.json as { bookingId: string }).bookingId) ?? '',
      )?.user_id;
    else if (e.endpoint === 'DELETE /holds/:id')
      owner = holdsById.get(e.path.split('/')[2] as string)?.user_id;
    else if (e.endpoint === 'DELETE /waitlist/:id')
      owner = entriesById.get(e.path.split('/')[2] as string)?.user_id;
    else if (e.endpoint === 'POST /events/:id/waitlist')
      owner = entriesById.get((e.json as { entryId: string }).entryId)?.user_id;
    else continue;
    if (owner !== undefined && owner !== e.userId)
      checks.fail(
        'C9',
        `${e.userId} got ${e.status} on ${e.method} ${e.path} for something of ${owner}'s (request ${e.seq})`,
      );
  }

  const sentBy = (prefix: string, method: string): Map<string, Set<string>> => {
    const m = new Map<string, Set<string>>();
    for (const e of input.log)
      if (e.method === method && e.path.startsWith(prefix) && e.userId !== null) {
        const id = e.path.split('/')[2] as string;
        m.set(id, (m.get(id) ?? new Set()).add(e.userId));
      }
    return m;
  };
  const holdCancels = sentBy('/holds/', 'DELETE');
  const entryLeaves = sentBy('/waitlist/', 'DELETE');
  for (const h of input.end.holds)
    if (
      h.status === 'CANCELLED' &&
      input.users.has(h.user_id) &&
      !holdCancels.get(h.id)?.has(h.user_id)
    )
      checks.fail(
        'C9',
        `hold ${h.id} of ${h.user_id} is CANCELLED, but its owner never asked to cancel it`,
      );
  for (const w of input.end.entries)
    if (
      w.status === 'CANCELLED' &&
      input.users.has(w.user_id) &&
      !entryLeaves.get(w.id)?.has(w.user_id)
    )
      checks.fail('C9', `entry ${w.id} of ${w.user_id} is CANCELLED, but its owner never left it`);
}

function meets(e: Exchange): boolean {
  if (!e.expect) return true;
  const label = statusLabel(e);
  return e.expect.allowed.some((a) => label === a || label.startsWith(`${a} `));
}

function contract(checks: Checks, log: readonly Exchange[]): void {
  for (const e of log) {
    if (e.problem !== undefined)
      checks.fail(
        'C10',
        `${e.method} ${e.path} (${e.tag ?? e.endpoint}, request ${e.seq}): ${e.problem}`,
      );
    else if (e.expect?.check === 'C10' && e.outcome === 'response' && !meets(e))
      checks.fail(
        'C10',
        `${e.method} ${e.path} (${e.expect.why}, request ${e.seq}): got ${statusLabel(e)}, expected ${e.expect.allowed.join(' or ')}`,
      );
  }
}

/** X1: what the API said happened is what the database holds, and a hold ends one way. */
function responsesAgree(
  checks: Checks,
  responses: readonly Exchange[],
  end: EndState,
  holdsById: Map<string, HoldRow>,
  entriesById: Map<string, EntryRow>,
): void {
  const bookingsById = new Map(end.bookings.map((b) => [b.id, b]));
  const endings = new Map<string, Set<string>>();
  const leaves = new Map<string, number>();
  for (const e of responses) {
    if (e.status === 201 && e.endpoint === 'POST /events/:id/holds') {
      const r = e.json as { holdId: string; seatIds: string[]; expiresAt: string };
      const h = holdsById.get(r.holdId);
      if (!h) checks.fail('X1', `201 hold ${r.holdId} (request ${e.seq}) is not in the database`);
      else if (
        [...h.seat_ids].sort().join() !== [...r.seatIds].sort().join() ||
        h.expires_at.getTime() !== Date.parse(r.expiresAt)
      )
        checks.fail(
          'X1',
          `201 hold ${r.holdId} says ${r.seatIds.join(', ')} until ${r.expiresAt}; the database says ${h.seat_ids.join(', ')} until ${h.expires_at.toISOString()}`,
        );
    }
    if (e.status === 200 && e.endpoint === 'POST /holds/:id/confirm') {
      const r = e.json as { bookingId: string };
      const holdId = e.path.split('/')[2] as string;
      const b = bookingsById.get(r.bookingId);
      if (!b || b.hold_id !== holdId)
        checks.fail(
          'X1',
          `confirm of ${holdId} answered booking ${r.bookingId} (request ${e.seq}), which the database ${b ? `gives hold ${b.hold_id}` : 'does not have'}`,
        );
      endings.set(
        holdId,
        (endings.get(holdId) ?? new Set()).add(
          e.key === undefined ? `confirm ${e.seq}` : `confirm key ${e.key}`,
        ),
      );
    }
    if (e.status === 204 && e.endpoint === 'DELETE /holds/:id') {
      const holdId = e.path.split('/')[2] as string;
      if (holdsById.get(holdId)?.status !== 'CANCELLED')
        checks.fail(
          'X1',
          `cancel of ${holdId} answered 204 (request ${e.seq}), the hold is ${holdsById.get(holdId)?.status}`,
        );
      endings.set(holdId, (endings.get(holdId) ?? new Set()).add(`cancel ${e.seq}`));
    }
    if (e.status === 201 && e.endpoint === 'POST /events/:id/waitlist') {
      const r = e.json as { entryId: string; section: string; count: number };
      const w = entriesById.get(r.entryId);
      if (!w || w.section !== r.section || w.seat_count !== r.count)
        checks.fail('X1', `201 entry ${r.entryId} (request ${e.seq}) does not match the database`);
    }
    if (e.status === 204 && e.endpoint === 'DELETE /waitlist/:id') {
      const entryId = e.path.split('/')[2] as string;
      leaves.set(entryId, (leaves.get(entryId) ?? 0) + 1);
      if (entriesById.get(entryId)?.status !== 'CANCELLED')
        checks.fail(
          'X1',
          `leave of ${entryId} answered 204 (request ${e.seq}), the entry is ${entriesById.get(entryId)?.status}`,
        );
    }
  }
  for (const [holdId, ways] of endings)
    if (ways.size > 1)
      checks.fail(
        'X1',
        `hold ${holdId} ended successfully more than once: ${[...ways].join(', ')}`,
      );
  for (const [entryId, n] of leaves)
    if (n > 1) checks.fail('X1', `entry ${entryId} was left with 204 ${n} times`);
  for (const h of end.holds)
    if (h.expires_at.getTime() - h.created_at.getTime() !== 600_000)
      checks.fail(
        'X1',
        `hold ${h.id} lasts ${(h.expires_at.getTime() - h.created_at.getTime()) / 1000} s, not 600 s (R4)`,
      );
}
