import {
  encodeUserId,
  type ConfirmHoldResponse,
  type CreateHoldResponse,
  type ErrorBody,
  type MeResponse,
  type Seat,
  type WaitlistEntry,
} from '@app/contracts';

import { wallNow, type Endpoint, type Exchange, type RequestOptions } from './client.ts';
import { normalOutcomes } from './contract.ts';
import type { Random } from './random.ts';
import { pickSeats } from './venue.ts';
import type { World } from './world.ts';

export const BEHAVIOURS = [
  'decisive',
  'impatient',
  'bad-network',
  'refresher',
  'walk-away',
  'changer',
  'late-confirmer',
  'spammer',
  'two-tabs',
  'queuer',
  'careless',
  'snooper',
  'lookalike',
] as const;

export type Behaviour = (typeof BEHAVIOURS)[number];

export interface HoldView {
  holdId: string;
  seatIds: string[];
  expiresAt: string;
  fromWaitlist: boolean;
}

export interface Stats {
  holds: number;
  bookings: number;
  seatsBooked: number;
  joins: number;
  offers: number;
  soldOut: boolean;
}

type SendOptions = Omit<RequestOptions, 'person' | 'header' | 'userId'> & {
  header?: string | null;
  userId?: string | null;
};

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

/** One simulated human: what they know about their own seats, and how they act on it. */
export class Person {
  readonly index: number;
  readonly name: string;
  readonly header: string;
  readonly behaviour: Behaviour;
  readonly random: Random;
  readonly world: World;
  /** The script the name is written in, for the summary. */
  script = 'Latin';
  map: Seat[] = [];
  hold: HoldView | null = null;
  entry: { entryId: string; section: string; count: number } | null = null;
  readonly bookings = new Map<string, string[]>();
  /**
   * False while something happened that the person cannot see for sure (a cut request, another
   * tab, a waitlist offer that may arrive): what they read is then not checked against it.
   */
  certain = true;
  readonly stats: Stats = {
    holds: 0,
    bookings: 0,
    seatsBooked: 0,
    joins: 0,
    offers: 0,
    soldOut: false,
  };
  private readonly holdsSeen = new Set<string>();

  constructor(index: number, name: string, behaviour: Behaviour, random: Random, world: World) {
    this.index = index;
    this.name = name;
    this.header = encodeUserId(name);
    this.behaviour = behaviour;
    this.random = random;
    this.world = world;
  }

  get label(): string {
    return `#${this.index} ${this.name} (${this.behaviour})`;
  }

  active(): boolean {
    return this.world.active();
  }

  /** Waits like a person thinking; false when the crowd's time ran out meanwhile. */
  async pause(minMs: number, maxMs: number): Promise<boolean> {
    const left = this.world.crowdEndAt - wallNow();
    await sleep(Math.min(this.random.between(minMs, maxMs), left));
    return this.active();
  }

  async sleepUntil(time: number): Promise<boolean> {
    await sleep(Math.min(time, this.world.crowdEndAt) - wallNow());
    return this.active();
  }

  newKey(): string {
    return `${this.world.runTag}-${this.index}-${this.random.hex(16)}`;
  }

  send(o: SendOptions): Promise<Exchange> {
    return this.world.client.send({
      person: this.index,
      header: o.header === undefined ? this.header : o.header,
      userId: o.userId === undefined ? this.name : o.userId,
      ...o,
      expect: o.expect ?? {
        allowed: normalOutcomes(o.endpoint),
        why: 'a well-formed request about the person’s own seats',
        check: 'C10',
      },
    });
  }

  // ── reads ──────────────────────────────────────────────────────────────────────────────────

  async readMap(tag?: string): Promise<Seat[] | null> {
    const e = await this.send({
      method: 'GET',
      path: `/events/${this.world.eventId}/seats`,
      endpoint: 'GET /events/:id/seats',
      tag,
    });
    if (e.status !== 200) return null;
    this.map = e.json as Seat[];
    this.verifyMap(this.map);
    return this.map;
  }

  async readMe(tag?: string, verify = true): Promise<MeResponse | null> {
    const e = await this.send({ method: 'GET', path: '/me', endpoint: 'GET /me', tag });
    if (e.status !== 200) return null;
    const me = e.json as MeResponse;
    if (verify) this.verifyMe(me);
    return me;
  }

  /** Reads the map, and `/me` too when `withMe`, at the same moment as a page refresh does. */
  async look(withMe = false): Promise<MeResponse | null> {
    const [, me] = await Promise.all([this.readMap(), withMe ? this.readMe() : null]);
    return me;
  }

  /** Takes the server's word for the person's state, after something they could not see. */
  async resync(): Promise<MeResponse | null> {
    const me = await this.readMe('resync', false);
    if (me === null) {
      this.certain = false;
      return null;
    }
    this.certain = true;
    this.hold = me.activeHold;
    if (this.hold) this.noteHold(this.hold.holdId, this.hold.fromWaitlist);
    const waiting = me.waitlist.find((w) => w.status === 'waiting');
    this.entry = waiting
      ? { entryId: waiting.entryId, section: waiting.section, count: waiting.count }
      : null;
    for (const b of me.bookings) this.addBooking(b.bookingId, b.seatIds);
    return me;
  }

  // ── writes ─────────────────────────────────────────────────────────────────────────────────

  async holdSeats(
    seatIds: unknown,
    o: {
      key?: string | undefined;
      cut?: number | 'response' | undefined;
      tag?: string | undefined;
    } = {},
  ): Promise<Exchange> {
    const path = `/events/${this.world.eventId}/holds`;
    const e = await this.send({
      method: 'POST',
      path,
      endpoint: 'POST /events/:id/holds',
      body: { seatIds },
      key: o.key,
      cut: o.cut,
      tag: o.tag,
    });
    if (e.outcome !== 'response') this.certain = false;
    if (e.status === 201) {
      const h = e.json as CreateHoldResponse;
      this.hold = {
        holdId: h.holdId,
        seatIds: h.seatIds,
        expiresAt: h.expiresAt,
        fromWaitlist: false,
      };
      this.noteHold(h.holdId, false);
      this.world.sampleSkew(h.expiresAt, e.sentAt, e.receivedAt as number);
    }
    if (o.key !== undefined && e.status !== undefined && e.status < 300)
      this.world.seenKeys.push({ owner: this.name, key: o.key, path, body: e.body });
    return e;
  }

  async confirm(
    holdId: string,
    o: {
      key?: string | undefined;
      cut?: number | 'response' | undefined;
      tag?: string | undefined;
    } = {},
  ): Promise<Exchange> {
    const path = `/holds/${holdId}/confirm`;
    const e = await this.send({
      method: 'POST',
      path,
      endpoint: 'POST /holds/:id/confirm',
      key: o.key,
      cut: o.cut,
      tag: o.tag,
    });
    if (e.status === 200) {
      const b = e.json as ConfirmHoldResponse;
      this.addBooking(b.bookingId, b.seatIds);
      if (this.hold?.holdId === holdId) this.hold = null;
    } else if (e.code === 'HOLD_EXPIRED' && this.hold?.holdId === holdId) {
      this.hold = null;
    } else if (e.code === 'HOLD_NOT_ACTIVE' || e.outcome !== 'response') {
      // Confirmed by another tab or a cut request, or cancelled: only /me can tell.
      this.certain = false;
    }
    if (o.key !== undefined && e.status !== undefined && e.status < 300)
      this.world.seenKeys.push({ owner: this.name, key: o.key, path, body: e.body });
    return e;
  }

  async cancel(holdId: string, tag?: string): Promise<Exchange> {
    const e = await this.send({
      method: 'DELETE',
      path: `/holds/${holdId}`,
      endpoint: 'DELETE /holds/:id',
      tag,
    });
    if ((e.status === 204 || e.code === 'HOLD_NOT_ACTIVE') && this.hold?.holdId === holdId)
      this.hold = null;
    if (e.code === 'HOLD_NOT_ACTIVE' || e.outcome !== 'response') this.certain = false;
    return e;
  }

  async join(section: unknown, count: unknown, tag?: string): Promise<Exchange> {
    const e = await this.send({
      method: 'POST',
      path: `/events/${this.world.eventId}/waitlist`,
      endpoint: 'POST /events/:id/waitlist',
      body: { section, count },
      tag,
    });
    if (e.outcome !== 'response') this.certain = false;
    if (e.status === 201) {
      const w = e.json as WaitlistEntry;
      this.entry = { entryId: w.entryId, section: w.section, count: w.count };
      this.stats.joins++;
      this.world.seenEntries.push({ entryId: w.entryId, owner: this.name });
    }
    return e;
  }

  async leave(entryId: string, tag?: string): Promise<Exchange> {
    const e = await this.send({
      method: 'DELETE',
      path: `/waitlist/${entryId}`,
      endpoint: 'DELETE /waitlist/:id',
      tag,
    });
    if (
      (e.status === 204 || e.code === 'WAITLIST_ENTRY_NOT_ACTIVE') &&
      this.entry?.entryId === entryId
    )
      this.entry = null;
    return e;
  }

  // ── the usual path ─────────────────────────────────────────────────────────────────────────

  /** How many seats this person wants: mostly 2, rarely 5 or 6. */
  wantedCount(): number {
    return this.random.weighted([
      [1, 18],
      [2, 40],
      [3, 20],
      [4, 15],
      [5, 4],
      [6, 3],
    ]);
  }

  /**
   * Looks at the map, picks seats, presses Hold, and reacts to each refusal as the page suggests,
   * up to six tries. True when the person ends up holding seats.
   */
  async buy(
    count: number,
    o: { section?: string; scattered?: boolean; withKey?: boolean; tag?: string } = {},
  ): Promise<boolean> {
    const avoid = new Set<string>();
    let next: string[] | null = null;
    for (let attempt = 0; attempt < 6 && this.active(); attempt++) {
      if (next === null) {
        if (attempt > 0 || this.map.length === 0) await this.readMap();
        const options: Parameters<typeof pickSeats>[3] = { avoid };
        if (o.section !== undefined) options.section = o.section;
        if (attempt === 0 && o.scattered) options.scattered = true;
        next = pickSeats(this.random, this.map, count, options);
        if (next.length === 0) {
          this.stats.soldOut = true;
          return false;
        }
      }
      const seats: string[] = next;
      next = null;
      const withKey = o.withKey ?? this.random.chance(0.5);
      const e = await this.holdSeats(seats, {
        key: withKey ? this.newKey() : undefined,
        tag: o.tag ?? `${this.behaviour}:hold`,
      });
      if (e.status === 201) return true;
      if (e.outcome !== 'response') {
        await this.resync();
        if (this.hold) return true;
        continue;
      }
      const error = (e.json as ErrorBody | undefined)?.error;
      switch (e.code) {
        case 'SEAT_UNAVAILABLE':
          for (const s of error?.unavailable ?? seats) avoid.add(s);
          if (!(await this.pause(300, 1500))) return false;
          break;
        case 'SEAT_GAP':
          if (error?.alternatives?.length && this.random.chance(0.7))
            next = takeAlternatives(seats, error.alternatives);
          break;
        case 'ACTIVE_HOLD_EXISTS':
          await this.resync();
          if (this.hold) return true;
          break;
        case 'ON_WAITLIST':
          await this.resync();
          if (this.entry) await this.leave(this.entry.entryId, `${this.behaviour}:leave-to-hold`);
          break;
        case 'RATE_LIMITED':
          if (
            !(await this.pause(
              Number(e.retryAfter ?? 1) * 1000,
              Number(e.retryAfter ?? 1) * 1000 + 500,
            ))
          )
            return false;
          break;
        default:
          return false;
      }
    }
    return this.hold !== null;
  }

  // ── what the person reads must agree with what they did ────────────────────────────────────

  private holdIsFresh(): boolean {
    return this.hold !== null && wallNow() < this.world.localTimeOf(this.hold.expiresAt) - 3000;
  }

  private verifyMap(map: readonly Seat[]): void {
    if (!this.certain) return;
    const status = new Map(map.map((s) => [s.seatId, s.status]));
    if (this.holdIsFresh() && this.hold) {
      const notMine = this.hold.seatIds.filter((s) => status.get(s) !== 'mine');
      if (notMine.length > 0)
        this.world.anomaly(
          'X2',
          this.label,
          `holds ${this.hold.holdId} but the map shows ${notMine.map((s) => `${s} ${status.get(s)}`).join(', ')}`,
        );
    }
    for (const seats of this.bookings.values())
      for (const s of seats) {
        const st = status.get(s) ?? 'missing';
        this.world.note('a seat the viewer booked, on the viewer’s map', st);
        if (st !== 'booked' && st !== 'mine')
          this.world.anomaly('X2', this.label, `booked ${s} but the map shows it ${st}`);
      }
  }

  private verifyMe(me: MeResponse): void {
    if (!this.certain) return;
    if (this.holdIsFresh() && this.hold && me.activeHold?.holdId !== this.hold.holdId)
      this.world.anomaly(
        'X2',
        this.label,
        `holds ${this.hold.holdId} but /me shows ${me.activeHold ? `hold ${me.activeHold.holdId}` : 'no active hold'}`,
      );
    if (this.hold === null && this.entry === null && me.activeHold !== null)
      this.world.anomaly(
        'X2',
        this.label,
        `holds nothing and waits nowhere, but /me shows hold ${me.activeHold.holdId}`,
      );
    const listed = new Set(me.bookings.map((b) => b.bookingId));
    for (const bookingId of this.bookings.keys())
      if (!listed.has(bookingId))
        this.world.anomaly('X2', this.label, `booking ${bookingId} is missing from /me`);
    if (this.entry && !me.waitlist.some((w) => w.entryId === this.entry?.entryId))
      this.world.anomaly(
        'X2',
        this.label,
        `waitlist entry ${this.entry.entryId} is missing from /me`,
      );
  }

  private noteHold(holdId: string, fromWaitlist: boolean): void {
    if (this.holdsSeen.has(holdId)) return;
    this.holdsSeen.add(holdId);
    this.stats.holds++;
    if (fromWaitlist) this.stats.offers++;
    this.world.seenHolds.push({ holdId, owner: this.name });
  }

  private addBooking(bookingId: string, seatIds: string[]): void {
    if (this.bookings.has(bookingId)) return;
    this.bookings.set(bookingId, seatIds);
    this.stats.bookings++;
    this.stats.seatsBooked += seatIds.length;
  }
}

/** A refused selection with the page's suggestions taken: each row's seats swapped for its first block. */
function takeAlternatives(seats: readonly string[], alternatives: readonly string[][]): string[] {
  const rowOf = (s: string): string => s.split('-').slice(0, 2).join('-');
  let next = [...seats];
  const done = new Set<string>();
  for (const block of alternatives) {
    const row = block[0] === undefined ? undefined : rowOf(block[0]);
    if (row === undefined || done.has(row)) continue;
    done.add(row);
    next = next.filter((s) => rowOf(s) !== row).concat(block);
  }
  return next;
}

export function endpointOf(path: string, method: string): Endpoint {
  if (method === 'GET' && path === '/events') return 'GET /events';
  if (method === 'GET' && /^\/events\/[^/]+\/seats$/.test(path)) return 'GET /events/:id/seats';
  if (method === 'GET' && path === '/me') return 'GET /me';
  if (method === 'POST' && /^\/events\/[^/]+\/holds$/.test(path)) return 'POST /events/:id/holds';
  if (method === 'POST' && /^\/holds\/[^/]+\/confirm$/.test(path)) return 'POST /holds/:id/confirm';
  if (method === 'DELETE' && /^\/holds\/[^/]+$/.test(path)) return 'DELETE /holds/:id';
  if (method === 'POST' && /^\/events\/[^/]+\/waitlist$/.test(path))
    return 'POST /events/:id/waitlist';
  if (method === 'DELETE' && /^\/waitlist\/[^/]+$/.test(path)) return 'DELETE /waitlist/:id';
  return 'other';
}
