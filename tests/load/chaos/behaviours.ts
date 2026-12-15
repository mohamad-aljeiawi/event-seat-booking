import type { Exchange, Expectation } from './client.ts';
import { statusLabel, wallNow } from './client.ts';
import { endpointOf, sleep, type Behaviour, type HoldView, type Person } from './person.ts';
import { favouriteSection, freeIn, pickSeats, sectionOf } from './venue.ts';

type Flow = (p: Person) => Promise<void>;

const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** How several answers to one moment read in the summary: `201 + 409 ACTIVE_HOLD_EXISTS`. */
const together = (exchanges: readonly (Exchange | null)[]): string =>
  exchanges
    .map((e) => (e === null ? 'not sent' : statusLabel(e)))
    .sort()
    .join(' + ');

/** The popular section with the fewest free seats: where a queue forms first. */
function fullestSection(p: Person, among: readonly string[] = ['A', 'B', 'C']): string {
  return [...among].sort((a, b) => freeIn(p.map, a).length - freeIn(p.map, b).length)[0] as string;
}

/** Mostly the answer lost on the way back (the server did the work); else cut while sending. */
const cutOff = (p: Person): number | 'response' =>
  p.random.chance(0.6) ? 'response' : p.random.int(0, 4);

/** Confirms, or with probability `changeOfHeart` decides against it and cancels. */
async function confirmOrDecline(p: Person, tag: string, changeOfHeart: number): Promise<void> {
  if (p.hold && p.random.chance(changeOfHeart)) await p.cancel(p.hold.holdId, `${tag}-declined`);
  else await confirmIfHolding(p, tag);
}

async function confirmIfHolding(
  p: Person,
  tag: string,
  withKey = p.random.chance(0.5),
): Promise<void> {
  if (p.hold) await p.confirm(p.hold.holdId, { key: withKey ? p.newKey() : undefined, tag });
}

// ── behaviours ─────────────────────────────────────────────────────────────────────────────────

/** Picks, holds, thinks a little, confirms. */
const decisive: Flow = async (p) => {
  await p.look();
  if (!(await p.buy(p.wantedCount()))) return;
  if (!(await p.pause(2000, 15000))) return;
  await confirmOrDecline(p, 'decisive:confirm', 0.1);
  await p.readMe();
  if (!p.random.chance(0.1) || !(await p.pause(3000, 10000))) return;
  if ((await p.buy(p.wantedCount())) && (await p.pause(2000, 8000)))
    await confirmIfHolding(p, 'decisive:confirm-again');
};

/** Double and triple clicks Hold, then Confirm: with one key, with none, with a new one each. */
const impatient: Flow = async (p) => {
  await p.look();
  const count = p.wantedCount();
  const seats = pickSeats(p.random, p.map, count);
  if (seats.length === 0) {
    p.stats.soldOut = true;
    return;
  }
  const variant = p.random.weighted([
    ['same-key', 4],
    ['no-key', 3],
    ['new-keys', 2],
    ['same-key-changed-selection', 1],
  ] as const);
  const key = p.newKey();
  p.certain = false;
  const clicks = await Promise.all(
    range(p.random.int(2, 3)).map(async (i) => {
      await sleep(i * p.random.int(0, 60));
      let body = seats;
      if (variant === 'same-key-changed-selection' && i > 0) {
        const other = pickSeats(p.random, p.map, count, { avoid: new Set(seats) });
        if (other.length > 0) body = other;
      }
      const k = variant === 'no-key' ? undefined : variant === 'new-keys' ? p.newKey() : key;
      return p.holdSeats(body, { key: k, tag: `impatient:hold-${variant}` });
    }),
  );
  p.world.note(`impatient: Hold clicked ${clicks.length}× (${variant})`, together(clicks));
  await p.resync();
  if (!p.hold && !(await p.buy(count))) return;
  if (!(await p.pause(1000, 8000)) || !p.hold) return;

  const holdId = p.hold.holdId;
  const confirmVariant = p.random.chance(0.6) ? 'same-key' : 'no-key';
  const confirmKey = p.newKey();
  p.certain = false;
  const confirms = await Promise.all(
    range(p.random.int(2, 3)).map(async (i) => {
      await sleep(i * p.random.int(0, 60));
      return p.confirm(holdId, {
        key: confirmVariant === 'same-key' ? confirmKey : undefined,
        tag: `impatient:confirm-${confirmVariant}`,
      });
    }),
  );
  p.world.note(
    `impatient: Confirm clicked ${confirms.length}× (${confirmVariant})`,
    together(confirms),
  );
  await p.resync();
};

/** Requests cut off mid-flight, retried with the same key or a new one. */
const badNetwork: Flow = async (p) => {
  await p.look();
  const count = p.wantedCount();
  const seats = pickSeats(p.random, p.map, count);
  if (seats.length === 0) {
    p.stats.soldOut = true;
    return;
  }
  const key = p.newKey();
  const first = await p.holdSeats(seats, {
    key,
    cut: cutOff(p),
    tag: 'bad-network:hold-cut',
  });
  if (first.outcome === 'cut') {
    if (!(await p.pause(300, 3000))) return;
    const same = p.random.chance(0.6);
    const retry = await p.holdSeats(seats, {
      key: same ? key : p.newKey(),
      tag: same ? 'bad-network:hold-retry-same-key' : 'bad-network:hold-retry-new-key',
    });
    p.world.note(
      `bad network: Hold cut, retried with ${same ? 'the same' : 'a new'} key`,
      statusLabel(retry),
    );
    await p.resync();
  } else if (first.status !== 201) {
    await p.resync();
  }
  if (!p.hold && !(await p.buy(count))) return;
  if (!(await p.pause(1000, 8000)) || !p.hold) return;

  const hold: HoldView = p.hold;
  const confirmKey = p.newKey();
  const attempts = [
    await p.confirm(hold.holdId, {
      key: confirmKey,
      cut: p.random.chance(0.8) ? cutOff(p) : undefined,
      tag: 'bad-network:confirm-cut',
    }),
  ];
  if (attempts[0]?.outcome === 'cut') {
    await p.pause(300, 3000);
    const how = p.random.weighted([
      ['the same', 6],
      ['a new', 3],
      ['no', 1],
    ] as const);
    const retry = await p.confirm(hold.holdId, {
      key: how === 'the same' ? confirmKey : how === 'a new' ? p.newKey() : undefined,
      tag: `bad-network:confirm-retry-${how.replace(' ', '-')}-key`,
    });
    attempts.push(retry);
    p.world.note(`bad network: Confirm cut, retried with ${how} key`, statusLabel(retry));
  }
  const me = await p.resync();
  const saidDone = attempts.some((e) => e.status === 200 || e.code === 'HOLD_NOT_ACTIVE');
  const fresh = wallNow() < p.world.localTimeOf(hold.expiresAt) - 3000;
  const booked = me?.bookings.some((b) => b.seatIds.join() === [...hold.seatIds].join());
  if (me && saidDone && fresh && !booked)
    p.world.anomaly(
      'X2',
      p.label,
      `confirm of ${hold.holdId} answered ${attempts.map(statusLabel).join(', then ')}, but /me lists no booking of ${hold.seatIds.join(', ')}`,
    );
};

/** Reads the map and /me between every step and while thinking. */
const refresher: Flow = async (p) => {
  await p.look(true);
  if (!(await p.buy(p.wantedCount()))) return;
  await p.look(true);
  const until = wallNow() + p.random.between(4000, 20000);
  while (wallNow() < until && p.active()) {
    await p.look(true);
    if (!(await p.pause(700, 2500))) return;
  }
  if (!p.hold) return;
  await p.look(true);
  if (p.random.chance(0.15)) await p.cancel(p.hold.holdId, 'refresher:declined');
  else await confirmIfHolding(p, 'refresher:confirm', true);
  await p.look(true);
  if (await p.pause(500, 2000)) await p.look(true);
};

/** Holds seats and never comes back. */
const walkAway: Flow = async (p) => {
  await p.look();
  await p.buy(p.wantedCount());
  if (p.random.chance(0.5)) await p.look();
};

/** Cancels and holds other seats, several times. */
const changer: Flow = async (p) => {
  await p.look(true);
  if (!(await p.buy(p.wantedCount()))) return;
  const changes = p.random.int(2, 4);
  for (let i = 0; i < changes && p.hold; i++) {
    if (!(await p.pause(1000, 6000)) || !p.hold) return;
    await p.cancel(p.hold.holdId, 'changer:cancel');
    await p.look(true);
    if (!(await p.buy(p.wantedCount()))) return;
  }
  if (!(await p.pause(1000, 5000)) || !p.hold) return;
  if (p.random.chance(0.6)) await confirmIfHolding(p, 'changer:confirm');
  else await p.cancel(p.hold.holdId, 'changer:cancel-final');
  await p.look(true);
};

/**
 * Confirms just before the expiry or just after it, by the database clock as read from the hold's
 * expiresAt. Only the long mode lasts long enough; in the quick mode they confirm near its end.
 */
const lateConfirmer: Flow = async (p) => {
  await p.look();
  if (!(await p.buy(p.wantedCount())) || !p.hold) return;
  const hold = p.hold;
  const expiry = p.world.localTimeOf(hold.expiresAt);
  if (expiry > p.world.crowdEndAt - 5000) {
    if (!(await p.sleepUntil(p.world.crowdEndAt - p.random.between(2000, 12000)))) return;
    await confirmOrDecline(p, 'late:confirm-slow', 0.3);
    return;
  }
  const before = p.random.chance(0.5);
  const target = before
    ? expiry - p.random.between(300, 3000)
    : expiry + p.random.between(150, 3000);
  if (!(await p.sleepUntil(target))) return;
  p.certain = false;
  if (!before && p.random.chance(0.25)) {
    const e = await p.cancel(hold.holdId, 'late:cancel-after-expiry');
    p.world.note('cancel sent just after the expiry', statusLabel(e));
  } else {
    const e = await p.confirm(hold.holdId, {
      key: p.newKey(),
      tag: before ? 'late:confirm-before-expiry' : 'late:confirm-after-expiry',
    });
    p.world.note(`confirm sent just ${before ? 'before' : 'after'} the expiry`, statusLabel(e));
  }
  await p.resync();
};

/** Sends Hold as fast as possible, past the rate limit and on; some honour Retry-After. */
const spammer: Flow = async (p) => {
  await p.look();
  const total = p.random.int(25, 45);
  const honour = p.random.chance(0.4);
  let sent = 0;
  p.certain = false;
  await Promise.all(
    range(p.random.int(1, 3)).map(async () => {
      while (p.active() && sent < total) {
        sent++;
        const seats = pickSeats(p.random, p.map, p.random.int(1, 2));
        if (seats.length === 0) return;
        const e = await p.holdSeats(seats, {
          tag: `spammer:hold${honour ? '-honours-retry-after' : ''}`,
        });
        if (e.code === 'RATE_LIMITED' && honour) {
          const wait = Number(e.retryAfter ?? 1) * 1000;
          if (!(await p.pause(wait, wait + 300))) return;
        } else await sleep(p.random.int(0, 25));
      }
    }),
  );
  await p.resync();
  if (p.hold && p.random.chance(0.5) && (await p.pause(500, 3000)))
    await confirmIfHolding(p, 'spammer:confirm');
};

/** The same person in two tabs at once. */
const twoTabs: Flow = async (p) => {
  const variant = p.random.pick([
    'hold+join',
    'hold+hold',
    'confirm+cancel',
    'confirm+confirm',
    'join+join',
    'leave+leave',
  ] as const);
  await p.look();
  const count = p.random.int(1, 4);
  const note = (answers: readonly (Exchange | null)[]): void =>
    p.world.note(`two tabs: ${variant} at the same moment`, together(answers));

  if (variant === 'hold+join') {
    const section = fullestSection(p);
    // Seats in the wanted section if any are left, else anywhere, while the other tab queues.
    let seats = pickSeats(p.random, p.map, count, { section });
    if (seats.length === 0) seats = pickSeats(p.random, p.map, count);
    p.certain = false;
    const [h, j] = await Promise.all([
      seats.length > 0 ? p.holdSeats(seats, { key: p.newKey(), tag: 'two-tabs:hold' }) : null,
      p.join(section, count, 'two-tabs:join'),
    ]);
    note([h, j]);
  } else if (variant === 'hold+hold') {
    const first = pickSeats(p.random, p.map, count);
    const second = pickSeats(p.random, p.map, count, { avoid: new Set(first) });
    if (first.length === 0 || second.length === 0) {
      p.stats.soldOut = true;
      return;
    }
    p.certain = false;
    note(
      await Promise.all([
        p.holdSeats(first, { tag: 'two-tabs:hold-tab-1' }),
        p.holdSeats(second, { key: p.newKey(), tag: 'two-tabs:hold-tab-2' }),
      ]),
    );
  } else if (variant === 'confirm+cancel' || variant === 'confirm+confirm') {
    if (!(await p.buy(count)) || !(await p.pause(1000, 6000)) || !p.hold) return;
    const holdId = p.hold.holdId;
    p.certain = false;
    note(
      await Promise.all([
        p.confirm(holdId, { key: p.newKey(), tag: `two-tabs:${variant}-tab-1` }),
        variant === 'confirm+cancel'
          ? p.cancel(holdId, 'two-tabs:confirm+cancel-tab-2')
          : p.confirm(holdId, { key: p.newKey(), tag: 'two-tabs:confirm+confirm-tab-2' }),
      ]),
    );
    await p.resync();
    return;
  } else if (variant === 'join+join') {
    const [s1, s2] = ['A', 'B', 'C'].sort(
      (a, b) => freeIn(p.map, a).length - freeIn(p.map, b).length,
    );
    p.certain = false;
    note(
      await Promise.all([
        p.join(s1 as string, count, 'two-tabs:join-tab-1'),
        p.join(s2 as string, count, 'two-tabs:join-tab-2'),
      ]),
    );
  } else {
    const j = await p.join(fullestSection(p), count, 'two-tabs:join');
    if (j.status !== 201 || !p.entry) {
      if (await p.buy(count)) await confirmIfHolding(p, 'two-tabs:confirm');
      return;
    }
    if (!(await p.pause(1000, 5000))) return;
    const entryId = p.entry.entryId;
    p.certain = false;
    note(
      await Promise.all([
        p.leave(entryId, 'two-tabs:leave-tab-1'),
        p.leave(entryId, 'two-tabs:leave-tab-2'),
      ]),
    );
    await p.resync();
    return;
  }
  await p.resync();
  if (p.hold) {
    if (await p.pause(1000, 6000)) await confirmIfHolding(p, 'two-tabs:confirm');
  } else if (p.entry) {
    await waitForOffer(p, 60_000, 0.05);
    if (p.entry && p.active()) await p.leave(p.entry.entryId, 'two-tabs:leave');
  }
};

/** Joins the queue when the section is full; leaves, rejoins, takes, refuses or ignores the offer. */
const queuer: Flow = async (p) => {
  await p.look(true);
  const count = p.random.int(1, 4);
  const section = p.random.chance(0.7) ? fullestSection(p) : favouriteSection(p.random);
  for (let attempt = 0; attempt < 4 && p.active(); attempt++) {
    if (freeIn(p.map, section).length >= count) {
      if (await p.buy(count, { section })) {
        if (await p.pause(1000, 8000)) await confirmIfHolding(p, 'queuer:confirm-direct');
        return;
      }
      if (p.stats.soldOut) p.stats.soldOut = false;
      await p.readMap();
      continue;
    }
    const j = await p.join(section, count, 'queuer:join');
    if (j.status === 201) break;
    if (j.code === 'SEATS_AVAILABLE') {
      await p.readMap();
      continue;
    }
    await p.resync();
    break;
  }
  if (p.hold) {
    if (await p.pause(1000, 8000)) await confirmIfHolding(p, 'queuer:confirm-direct');
    return;
  }
  if (p.entry) await waitForOffer(p, Infinity, 0.03);
};

/**
 * Polls /me as the page's notice would show an offer. On an offer: confirm half the time, cancel
 * or ignore it otherwise. While waiting, sometimes leaves and rejoins at the back.
 */
async function waitForOffer(p: Person, maxMs: number, leaveChance: number): Promise<void> {
  const until = wallNow() + maxMs;
  let rejoins = 0;
  while (p.active() && wallNow() < until && p.entry) {
    p.certain = false;
    if (!(await p.pause(1000, 3000))) return;
    const entry = p.entry;
    const me = await p.readMe('queuer:poll');
    if (p.random.chance(0.25)) await p.readMap();
    if (!me) continue;
    const offer = me.activeHold?.fromWaitlist ? me.activeHold : null;
    if (offer) {
      await p.resync();
      const sections = new Set(offer.seatIds.map(sectionOf));
      if (
        offer.seatIds.length !== entry.count ||
        sections.size !== 1 ||
        !sections.has(entry.section)
      )
        p.world.anomaly(
          'X3',
          p.label,
          `waited for ${entry.count} in ${entry.section}, offered ${offer.seatIds.join(', ')}`,
        );
      const choice = p.random.weighted([
        ['confirm', 5],
        ['cancel', 2.5],
        ['ignore', 2.5],
      ] as const);
      p.world.note('what queuers did with their offer', choice);
      if (choice === 'confirm' && (await p.pause(1000, 15000)))
        await p.confirm(offer.holdId, { key: p.newKey(), tag: 'queuer:confirm-offer' });
      if (choice === 'cancel' && (await p.pause(1000, 8000)))
        await p.cancel(offer.holdId, 'queuer:cancel-offer');
      return;
    }
    const listed = me.waitlist.find((w) => w.entryId === entry.entryId);
    if (listed && listed.status !== 'waiting') {
      await p.resync();
      if (listed.status === 'offered' && !p.hold && p.bookings.size === 0)
        p.world.anomaly(
          'X2',
          p.label,
          `entry ${entry.entryId} is offered, but /me shows no offer hold and no booking`,
        );
      return;
    }
    if (rejoins < 2 && p.random.chance(leaveChance)) {
      await p.leave(entry.entryId, 'queuer:leave');
      if (!(await p.pause(1000, 5000)) || !p.random.chance(0.6)) return;
      rejoins++;
      await p.readMap();
      const section = p.random.chance(0.5) ? entry.section : fullestSection(p);
      const j = await p.join(section, entry.count, 'queuer:rejoin');
      if (j.code === 'SEATS_AVAILABLE') {
        if (await p.buy(entry.count, { section }))
          await confirmIfHolding(p, 'queuer:confirm-direct');
        return;
      }
      if (j.status !== 201) await p.resync();
    }
  }
}

// ── careless clients ───────────────────────────────────────────────────────────────────────────

const INVALID = ['400 INVALID_REQUEST'];
const INVALID_OR_LIMITED = ['400 INVALID_REQUEST', '429 RATE_LIMITED'];

interface Mistake {
  name: string;
  allowed: string[];
  /** A reading the docs leave open: its answers are listed in the summary. */
  reading?: true;
  send(p: Person, expect: Expectation): Promise<Exchange>;
}

function badHold(name: string, body: unknown, extra: Partial<Mistake> = {}): Mistake {
  return {
    name,
    allowed: INVALID_OR_LIMITED,
    send: (p, expect) =>
      p.send({
        method: 'POST',
        path: `/events/${p.world.eventId}/holds`,
        endpoint: 'POST /events/:id/holds',
        body,
        expect,
        tag: `careless:${name}`,
      }),
    ...extra,
  };
}

function rawHold(name: string, rawBody: string, contentType?: string): Mistake {
  return {
    name,
    allowed: INVALID_OR_LIMITED,
    send: (p, expect) =>
      p.send({
        method: 'POST',
        path: `/events/${p.world.eventId}/holds`,
        endpoint: 'POST /events/:id/holds',
        rawBody,
        contentType,
        expect,
        tag: `careless:${name}`,
      }),
  };
}

function badJoin(name: string, body: unknown): Mistake {
  return {
    name,
    allowed: INVALID,
    send: (p, expect) =>
      p.send({
        method: 'POST',
        path: `/events/${p.world.eventId}/waitlist`,
        endpoint: 'POST /events/:id/waitlist',
        body,
        expect,
        tag: `careless:${name}`,
      }),
  };
}

function badUser(name: string, header: string | null, allowed = INVALID): Mistake {
  return {
    name,
    allowed,
    send: (p, expect) =>
      p.send({
        method: 'GET',
        path: '/me',
        endpoint: 'GET /me',
        header,
        userId: null,
        expect,
        tag: `careless:${name}`,
      }),
  };
}

function badPath(
  name: string,
  method: 'GET' | 'POST' | 'DELETE' | 'PUT',
  path: (p: Person) => string,
  allowed: string[],
  reading?: true,
): Mistake {
  return {
    name,
    allowed,
    ...(reading ? { reading } : {}),
    send: (p, expect) => {
      const resolved = path(p);
      return p.send({
        method,
        path: resolved,
        endpoint: endpointOf(resolved, method),
        expect,
        tag: `careless:${name}`,
      });
    },
  };
}

const sevenSeats = range(7).map((i) => `E-10-${i + 1}`);

const MISTAKES: readonly Mistake[] = [
  badHold('7 seats', sevenSeats),
  badHold('duplicate seats', ['C-9-1', 'C-9-1']),
  badHold('unknown section F', ['F-1-1']),
  badHold('row 11', ['A-11-1']),
  badHold('seat 0', ['A-1-0']),
  badHold('lower-case seat id', ['a-1-1']),
  badHold('trailing space in a seat id', ['B-4-7 ']),
  badHold('no seats', []),
  badHold('seatIds missing', undefined),
  badHold('seatIds a string', 'A-1-1'),
  badHold('seatIds numbers', [1, 2]),
  badHold('seatIds null', null),
  rawHold('broken JSON', '{"seatIds": ["E-10-1"'),
  rawHold('body null', 'null'),
  rawHold('body an array', '["E-10-1"]'),
  {
    name: 'valid JSON sent as text/plain',
    allowed: ['400 INVALID_REQUEST', '201', '409', '429 RATE_LIMITED'],
    reading: true,
    send: (p, expect) =>
      p.send({
        method: 'POST',
        path: `/events/${p.world.eventId}/holds`,
        endpoint: 'POST /events/:id/holds',
        rawBody: JSON.stringify({ seatIds: ['E-10-10'] }),
        contentType: 'text/plain',
        expect,
        tag: 'careless:text/plain body',
      }),
  },
  {
    name: 'Idempotency-Key of 256 characters',
    allowed: INVALID_OR_LIMITED,
    send: (p, expect) =>
      p.send({
        method: 'POST',
        path: `/events/${p.world.eventId}/holds`,
        endpoint: 'POST /events/:id/holds',
        body: { seatIds: ['E-10-10'] },
        key: 'k'.repeat(256),
        expect,
        tag: 'careless:key of 256 characters',
      }),
  },
  {
    name: 'Idempotency-Key with a tab',
    allowed: INVALID_OR_LIMITED,
    send: (p, expect) =>
      p.send({
        method: 'POST',
        path: `/events/${p.world.eventId}/holds`,
        endpoint: 'POST /events/:id/holds',
        body: { seatIds: ['E-10-10'] },
        key: 'tab\tkey',
        expect,
        tag: 'careless:key with a tab',
      }),
  },
  badPath('hold on an unknown event', 'POST', (p) => `/events/${p.random.uuid()}/holds`, [
    '404 EVENT_NOT_FOUND',
    '400 INVALID_REQUEST',
    '429 RATE_LIMITED',
  ]),
  badPath('seat map of an event id that is not a UUID', 'GET', () => '/events/not-a-uuid/seats', [
    '404 EVENT_NOT_FOUND',
  ]),
  badJoin('waitlist count 0', { section: 'B', count: 0 }),
  badJoin('waitlist count 7', { section: 'B', count: 7 }),
  badJoin('waitlist count 2.5', { section: 'B', count: 2.5 }),
  badJoin('waitlist count "2"', { section: 'B', count: '2' }),
  badJoin('waitlist section F', { section: 'F', count: 2 }),
  badJoin('waitlist section "a"', { section: 'a', count: 2 }),
  badJoin('waitlist section "AB"', { section: 'AB', count: 2 }),
  badJoin('waitlist body empty', {}),
  badUser('no X-User-Id', null),
  badUser('empty X-User-Id', ''),
  badUser('a name of 51 Arabic letters', encodeURIComponent('م'.repeat(51))),
  badUser('broken percent-encoding %ZZ', '%ZZ'),
  badUser('a lone % at the end', '100%'),
  badUser('raw Latin-1 bytes, not percent-encoded', 'José'),
  badUser('an encoded control character', '%07bell'),
  badUser('encoded bytes that are not UTF-8', '%C3%28'),
  badPath(
    'confirm a hold id that is not a UUID',
    'POST',
    () => '/holds/not-a-uuid/confirm',
    ['404 HOLD_NOT_FOUND', '400 INVALID_REQUEST'],
    true,
  ),
  badPath(
    'leave a waitlist entry id that is not a UUID',
    'DELETE',
    () => '/waitlist/12345',
    ['404 WAITLIST_ENTRY_NOT_FOUND', '400 INVALID_REQUEST'],
    true,
  ),
  badPath('an endpoint that does not exist', 'GET', () => '/holds', ['404 NOT_FOUND']),
  badPath(
    'a method the endpoint does not have',
    'PUT',
    (p) => `/holds/${p.random.uuid()}`,
    ['404 NOT_FOUND'],
    true,
  ),
];

/** The boundary that must pass: a name of exactly 50 Arabic letters. */
const FIFTY_LETTERS: Mistake = badUser(
  'a name of exactly 50 Arabic letters',
  encodeURIComponent('م'.repeat(50)),
  ['200'],
);

let nextMistake = 0;

/** Sends malformed requests, each mistake in turn across the careless crowd, then usually buys. */
const careless: Flow = async (p) => {
  const mistakes = [
    ...range(p.random.int(4, 7)).map(() => MISTAKES[nextMistake++ % MISTAKES.length] as Mistake),
  ];
  if (p.random.chance(0.3)) mistakes.push(FIFTY_LETTERS);
  for (const m of mistakes) {
    const e = await m.send(p, { allowed: m.allowed, why: m.name, check: 'C10' });
    if (m.reading) p.world.note(`careless: ${m.name}`, statusLabel(e));
    if (e.status === 201 && e.endpoint === 'POST /events/:id/holds') {
      await p.resync();
      if (p.hold) await p.cancel(p.hold.holdId, 'careless:cancel-accidental-hold');
    }
    if (!(await p.pause(200, 1500))) return;
  }
  if (p.random.chance(0.5) && (await p.buy(p.wantedCount())) && (await p.pause(1000, 5000)))
    await confirmIfHolding(p, 'careless:confirm');
};

// ── snoopers ───────────────────────────────────────────────────────────────────────────────────

/** Tries to confirm or cancel other people's holds and entries, by reusing ids, keys, or guessing. */
const snooper: Flow = async (p) => {
  await p.look();
  if (!(await p.pause(1000, 5000))) return;
  const actions = p.random.int(6, 12);
  for (let i = 0; i < actions && p.active(); i++) {
    await snoop(p);
    if (!(await p.pause(200, 1500))) return;
  }
};

async function snoop(p: Person): Promise<void> {
  const holds = p.world.seenHolds.filter((h) => h.owner !== p.name);
  const entries = p.world.seenEntries.filter((e) => e.owner !== p.name);
  const keys = p.world.seenKeys.filter((k) => k.owner !== p.name);
  const action = p.random.weighted([
    ['confirm-other', holds.length ? 3 : 0],
    ['cancel-other', holds.length ? 3 : 0],
    ['leave-other', entries.length ? 2 : 0],
    ['reuse-hold-key', keys.some((k) => k.path.endsWith('/holds')) ? 2 : 0],
    ['reuse-confirm-key', keys.some((k) => k.path.endsWith('/confirm')) ? 2 : 0],
    ['confirm-guess', 1],
    ['cancel-guess', 1],
    ['leave-guess', 1],
  ] as const);
  const other = (why: string, code: string): Expectation => ({
    allowed: [`404 ${code}`],
    why,
    check: 'C9',
  });
  const guess = (code: string): Expectation => ({
    allowed: [`404 ${code}`],
    why: 'a guessed id',
    check: 'C10',
  });
  switch (action) {
    case 'confirm-other': {
      const t = p.random.pick(holds);
      await p.send({
        method: 'POST',
        path: `/holds/${t.holdId}/confirm`,
        endpoint: 'POST /holds/:id/confirm',
        key: p.random.chance(0.5) ? p.newKey() : undefined,
        expect: other(`confirm ${t.owner}’s hold`, 'HOLD_NOT_FOUND'),
        tag: 'snooper:confirm-other',
      });
      return;
    }
    case 'cancel-other': {
      const t = p.random.pick(holds);
      await p.send({
        method: 'DELETE',
        path: `/holds/${t.holdId}`,
        endpoint: 'DELETE /holds/:id',
        expect: other(`cancel ${t.owner}’s hold`, 'HOLD_NOT_FOUND'),
        tag: 'snooper:cancel-other',
      });
      return;
    }
    case 'leave-other': {
      const t = p.random.pick(entries);
      await p.send({
        method: 'DELETE',
        path: `/waitlist/${t.entryId}`,
        endpoint: 'DELETE /waitlist/:id',
        expect: other(`remove ${t.owner}’s waitlist entry`, 'WAITLIST_ENTRY_NOT_FOUND'),
        tag: 'snooper:leave-other',
      });
      return;
    }
    case 'reuse-hold-key': {
      // Must be a new request of the snooper's own, never a replay of the owner's response.
      const t = p.random.pick(keys.filter((k) => k.path.endsWith('/holds')));
      const e = await p.send({
        method: 'POST',
        path: t.path,
        endpoint: 'POST /events/:id/holds',
        rawBody: t.body,
        key: t.key,
        tag: 'snooper:reuse-hold-key',
      });
      if (e.status === 201) {
        await p.resync();
        if (p.hold) await p.cancel(p.hold.holdId, 'snooper:cancel-own');
      }
      return;
    }
    case 'reuse-confirm-key': {
      const t = p.random.pick(keys.filter((k) => k.path.endsWith('/confirm')));
      await p.send({
        method: 'POST',
        path: t.path,
        endpoint: 'POST /holds/:id/confirm',
        key: t.key,
        expect: other(`replay ${t.owner}’s confirm with their key`, 'HOLD_NOT_FOUND'),
        tag: 'snooper:reuse-confirm-key',
      });
      return;
    }
    case 'confirm-guess':
      await p.send({
        method: 'POST',
        path: `/holds/${p.random.uuid()}/confirm`,
        endpoint: 'POST /holds/:id/confirm',
        expect: guess('HOLD_NOT_FOUND'),
        tag: 'snooper:confirm-guess',
      });
      return;
    case 'cancel-guess':
      await p.send({
        method: 'DELETE',
        path: `/holds/${p.random.uuid()}`,
        endpoint: 'DELETE /holds/:id',
        expect: guess('HOLD_NOT_FOUND'),
        tag: 'snooper:cancel-guess',
      });
      return;
    case 'leave-guess':
      await p.send({
        method: 'DELETE',
        path: `/waitlist/${p.random.uuid()}`,
        endpoint: 'DELETE /waitlist/:id',
        expect: guess('WAITLIST_ENTRY_NOT_FOUND'),
        tag: 'snooper:leave-guess',
      });
      return;
  }
}

// ── look-alike names ───────────────────────────────────────────────────────────────────────────

/**
 * Two people named `José` (NFC) and `José` (NFD): two users (ASSUMPTIONS 3.5). The second must not
 * see the first's seats as mine, nor confirm their hold.
 */
export async function lookalikes(a: Person, b: Person): Promise<void> {
  // The burst can hold every seat within seconds: wait for a release rather than give up.
  while (!a.hold && a.active()) {
    await a.look();
    if (await a.buy(2)) break;
    a.stats.soldOut = false;
    await a.pause(2000, 5000);
  }
  if (!a.hold) {
    a.world.note('look-alike names (NFC and NFD)', 'not exercised: no seat came free');
    return;
  }
  a.world.note('look-alike names (NFC and NFD)', 'exercised');
  const held = a.hold;
  const map = await b.readMap('lookalike:map');
  if (map) {
    const seen = held.seatIds.map((s) => `${s} ${map.find((x) => x.seatId === s)?.status}`);
    if (seen.some((s) => !s.endsWith(' held')))
      p9(b, `sees ${a.name} (NFC)’s held seats as ${seen.join(', ')}`);
  }
  const me = await b.readMe('lookalike:me');
  if (me?.activeHold)
    p9(b, `/me shows hold ${me.activeHold.holdId}, which belongs to ${a.name} (NFC)`);
  await b.send({
    method: 'POST',
    path: `/holds/${held.holdId}/confirm`,
    endpoint: 'POST /holds/:id/confirm',
    expect: {
      allowed: ['404 HOLD_NOT_FOUND'],
      why: 'the hold of a person whose name looks the same (NFC, not NFD)',
      check: 'C9',
    },
    tag: 'lookalike:confirm-other',
  });
  if (await b.buy(2)) {
    if (b.hold?.holdId === held.holdId) p9(b, `was handed ${a.name} (NFC)’s hold ${held.holdId}`);
    await confirmIfHolding(b, 'lookalike:confirm');
  }
  await confirmIfHolding(a, 'lookalike:confirm');
}

function p9(p: Person, text: string): void {
  p.world.anomaly('C9', p.label, text);
}

export const FLOWS: Record<Exclude<Behaviour, 'lookalike'>, Flow> = {
  decisive,
  impatient,
  'bad-network': badNetwork,
  refresher,
  'walk-away': walkAway,
  changer,
  'late-confirmer': lateConfirmer,
  spammer,
  'two-tabs': twoTabs,
  queuer,
  careless,
  snooper,
};
