import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { encodeUserId, errorBodySchema, HEADERS, seatListSchema } from '@app/contracts';
import { sql } from 'kysely';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { findDoubleBookings } from '../support/double-bookings.ts';
import { env } from '../support/env.ts';
import { clearRateLimits, openRedis } from '../support/redis.ts';
import { connectWorkers } from '../support/workers.ts';

// The brief's load scenario (section 7): 1,000 users start within one minute; each holds 1 to 4
// random free seats and confirms if the hold succeeds. Usage: pnpm load [--seed <n>] [--window <s>]

const USERS = 1000;
const DEFAULT_WINDOW_SECONDS = 5;
const REQUEST_TIMEOUT_MS = 30_000;
const RESULTS_FILE = fileURLToPath(new URL('../../docs/load-results.md', import.meta.url));

/** Refusals that are the booking rules working as designed under contention. */
const EXPECTED = new Set(['SEAT_UNAVAILABLE', 'SEAT_GAP']);

const { values: args } = parseArgs({
  options: { seed: { type: 'string' }, window: { type: 'string' } },
});
const seed = args.seed === undefined ? Math.floor(Math.random() * 2 ** 32) : Number(args.seed);
if (!Number.isInteger(seed) || seed < 0) throw new Error('--seed must be a whole number ≥ 0');
// Every user starts at a random moment within this window: a sales-opening burst by default.
const windowSeconds = Number(args.window ?? DEFAULT_WINDOW_SECONDS);
if (!(windowSeconds >= 0 && windowSeconds <= 60))
  throw new Error('--window must be a number of seconds from 0 to 60');

/** mulberry32: a small seeded generator, so a seed repeats every random choice. */
function random(state: number): () => number {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Endpoint = 'GET seats' | 'POST hold' | 'POST confirm';
const ENDPOINTS: Endpoint[] = ['GET seats', 'POST hold', 'POST confirm'];

interface Sample {
  endpoint: Endpoint;
  ms: number;
  /** The error code, `HTTP <status>` for an error without one, `NETWORK_ERROR`, or null. */
  code: string | null;
  instance: string | null;
}

const samples: Sample[] = [];
let soldOut = 0;

async function request(
  endpoint: Endpoint,
  method: string,
  path: string,
  userId: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const started = performance.now();
  try {
    const response = await fetch(`${env.apiUrl}${path}`, {
      method,
      headers: {
        [HEADERS.userId]: encodeUserId(userId),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text === '' ? undefined : JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    const error = errorBodySchema.safeParse(parsed);
    samples.push({
      endpoint,
      ms: performance.now() - started,
      code:
        response.status < 400
          ? null
          : error.success
            ? error.data.error.code
            : `HTTP ${response.status}`,
      instance: response.headers.get(HEADERS.instance),
    });
    return { status: response.status, body: parsed };
  } catch {
    samples.push({
      endpoint,
      ms: performance.now() - started,
      code: 'NETWORK_ERROR',
      instance: null,
    });
    return { status: 0, body: undefined };
  }
}

/** One simulated user; its random choices come from the seed and its index alone. */
async function user(index: number, eventId: string, runTag: string): Promise<void> {
  const next = random(seed + Math.imul(index, 0x9e3779b9));
  const userId = `load-${runTag}-${index}`;
  await new Promise((resolve) => setTimeout(resolve, next() * windowSeconds * 1000));

  const seats = await request('GET seats', 'GET', `/events/${eventId}/seats`, userId);
  if (seats.status !== 200) return;
  const free = seatListSchema
    .parse(seats.body)
    .filter((s) => s.status === 'free')
    .map((s) => s.seatId);
  // Fewer free seats than wanted: the user takes what is left, up to the count they wanted.
  const count = Math.min(1 + Math.floor(next() * 4), free.length);
  if (count === 0) {
    soldOut += 1;
    return;
  }
  const picked: string[] = [];
  for (let i = 0; i < count; i += 1)
    picked.push(...free.splice(Math.floor(next() * free.length), 1));

  const hold = await request('POST hold', 'POST', `/events/${eventId}/holds`, userId, {
    seatIds: picked,
  });
  if (hold.status !== 201) return;
  const { holdId } = hold.body as { holdId: string };
  await request('POST confirm', 'POST', `/holds/${holdId}/confirm`, userId);
}

function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1] ?? 0;
}

const ms = (n: number) => `${Math.round(n)} ms`;

const kind = (code: string) =>
  EXPECTED.has(code)
    ? 'expected: a booking rule working as designed'
    : code === 'NETWORK_ERROR' || /^HTTP 5/.test(code)
      ? 'FAULT'
      : 'unexpected: investigate';

const db = openDatabase();
const redis = openRedis();
const workers = connectWorkers();
try {
  const eventId = await seededEventId();

  // A known start: no holds, bookings, waitlist entries or idempotency records; no rate-limit
  // windows; the workers running.
  await resetBookingState(db);
  await clearRateLimits(redis);
  await workers.resume();

  const runTag = seed.toString(36);
  const startedAt = new Date();
  const started = performance.now();
  await Promise.all(Array.from({ length: USERS }, (_, i) => user(i, eventId, runTag)));
  const totalMs = performance.now() - started;

  const { rows: booked } = await sql<{ seats: number; bookings: number; users: number }>`
    select count(*)::int as seats, count(distinct b.id)::int as bookings,
      count(distinct h.user_id)::int as users
    from booking_seats bs
    join bookings b on b.id = bs.booking_id
    join holds h on h.id = b.hold_id
    where h.event_id = ${eventId}::uuid`.execute(db);
  const { rows: all } = await sql<{ n: number }>`
    select count(*)::int as n from seats where event_id = ${eventId}::uuid`.execute(db);
  const doubles = await findDoubleBookings(db, eventId);
  const stats = booked[0] ?? { seats: 0, bookings: 0, users: 0 };

  const failures = new Map<string, number>();
  for (const s of samples)
    if (s.code !== null) failures.set(s.code, (failures.get(s.code) ?? 0) + 1);
  const count = (k: string) =>
    [...failures].filter(([code]) => kind(code) === k).reduce((n, [, c]) => n + c, 0);
  const faults = count('FAULT');
  const unexpected = count('unexpected: investigate');

  const instances = new Map<string, number>();
  for (const s of samples)
    if (s.instance !== null) instances.set(s.instance, (instances.get(s.instance) ?? 0) + 1);

  const report = [
    '# Load results',
    '',
    `Run on ${startedAt.toISOString()} against ${env.apiUrl} (nginx in front of both API instances).`,
    '',
    'The script **reset the data before the run**: it deleted every hold, booking, waitlist entry',
    'and idempotency record, cleared the rate limits and resumed the workers. Every seat started free.',
    '',
    `- Seed: \`${seed}\` (repeat the random choices with \`pnpm load --seed ${seed}\`; the races between users still differ)`,
    `- Users: ${USERS}, each with its own id, starting at random moments within a window of ${windowSeconds} s (\`--window\`)`,
    `- Requests answered per API instance: ${[...instances].map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`,
    '',
    '## Result',
    '',
    '| Measure | Value |',
    '| --- | --- |',
    `| Seats booked (database) | **${stats.seats}** of ${all[0]?.n ?? '?'} (${stats.bookings} bookings by ${stats.users} users) |`,
    `| Double bookings found (database) | **${doubles.length}** |`,
    `| Failed requests | ${[...failures.values()].reduce((a, b) => a + b, 0)} of ${samples.length}: ${faults} real faults, ${unexpected} unexpected, the rest expected |`,
    `| 95th percentile response time | **${ms(p95(samples.map((s) => s.ms)))}** over all ${samples.length} requests |`,
    `| Total run time | **${(totalMs / 1000).toFixed(1)} s** |`,
    `| Users who found the event sold out (no free seat, no hold sent) | ${soldOut} |`,
    '',
    'Double bookings are counted by SQL on the rows, not from the responses: every seat with more',
    'than one live claim (a confirmed hold, or an active hold before its expiry).',
    ...doubles.map((d) => `- ${d.seatId}: ${d.claims} claims, ${d.bookings} of them bookings`),
    '',
    '## Failed requests, by error code',
    '',
    '| Code | Requests | Meaning |',
    '| --- | ---: | --- |',
    ...[...failures]
      .sort((a, b) => b[1] - a[1])
      .map(([code, n]) => `| ${code} | ${n} | ${kind(code)} |`),
    ...(failures.size === 0 ? ['| none | 0 | |'] : []),
    '',
    'SEAT_UNAVAILABLE: another user took a seat first (R1, R3). SEAT_GAP: the selection would leave',
    'a single seat alone (ASSUMPTIONS 1.1), which random picks often do. A FAULT is any 5xx or',
    'network error; anything else would be a bug in the script or the API.',
    '',
    '## Response times',
    '',
    '| Endpoint | Requests | p95 |',
    '| --- | ---: | ---: |',
    ...ENDPOINTS.map((e) => {
      const of = samples.filter((s) => s.endpoint === e).map((s) => s.ms);
      return `| ${e} | ${of.length} | ${ms(p95(of))} |`;
    }),
    '',
  ].join('\n');
  console.log(report);
  writeFileSync(RESULTS_FILE, report);
  console.log('(also written to docs/load-results.md)');

  if (doubles.length > 0 || faults > 0 || unexpected > 0) process.exitCode = 1;
} finally {
  await workers.close();
  await Promise.all([db.destroy(), redis.quit()]);
}
