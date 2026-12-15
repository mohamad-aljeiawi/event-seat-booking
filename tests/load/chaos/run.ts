/**
 * The human chaos load test: a crowd that behaves like real people (impatient, careless, cut off,
 * two tabs, snooping…) against the running stack through nginx, written from the docs and the
 * contracts alone. Checks the rules in periodic database snapshots and again after the workers
 * settle; prints a summary, writes it to docs/chaos-results.md, exits 1 when a check fails.
 *
 *   pnpm load:chaos [quick|long] [--seed <n>] [--people <n>] [--settle <seconds>] [--log <file>]
 *
 * --log writes every request and its answer as one JSON line each, for digging into evidence.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { encodeUserId, type Event, type Seat } from '@app/contracts';

import { openDatabase } from '../../support/db.ts';
import { env } from '../../support/env.ts';
import { FLOWS, lookalikes } from './behaviours.ts';
import { Checks, finalChecks, readEndState, settle, snapshot } from './checks.ts';
import { Client, wallNow } from './client.ts';
import { lookalikeNames, personName } from './names.ts';
import { Person, sleep, type Behaviour } from './person.ts';
import { Random } from './random.ts';
import { report } from './report.ts';
import { World, type Mode } from './world.ts';

const MODES: Record<
  Mode,
  { people: number; crowdSeconds: number; waves: number[]; snapshotEvery: number }
> = {
  quick: { people: 600, crowdSeconds: 110, waves: [25, 50, 75, 95], snapshotEvery: 5 },
  // Past the 10-minute mark, so the first holds expire and their seats go to the queue.
  long: {
    people: 900,
    crowdSeconds: 690,
    waves: [45, 120, 240, 400, 560, 606, 640],
    snapshotEvery: 15,
  },
};

/** Shares of the crowd. */
const SHARES: readonly (readonly [Exclude<Behaviour, 'lookalike'>, number])[] = [
  ['decisive', 18],
  ['impatient', 12],
  ['bad-network', 10],
  ['refresher', 10],
  ['walk-away', 8],
  ['changer', 8],
  ['late-confirmer', 6],
  ['spammer', 3],
  ['two-tabs', 7],
  ['queuer', 12],
  ['careless', 3],
  ['snooper', 3],
];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    mode: { type: 'string' },
    seed: { type: 'string' },
    people: { type: 'string' },
    settle: { type: 'string', default: '120' },
    log: { type: 'string' },
  },
});
const mode = (values.mode ?? positionals[0] ?? 'quick') as Mode;
if (!(mode in MODES)) throw new Error(`mode must be quick or long, not ${mode}`);
const seed = values.seed === undefined ? Date.now() % 1_000_000 : Number(values.seed);
const config = MODES[mode];
const peopleCount = values.people === undefined ? config.people : Number(values.people);
const outFile = fileURLToPath(new URL('../../../docs/chaos-results.md', import.meta.url));

/** When a person of this behaviour arrives, in seconds after sales open. */
function arrival(random: Random, behaviour: Behaviour): number {
  const last = config.crowdSeconds - 10;
  const burstShare =
    behaviour === 'snooper'
      ? 0
      : behaviour === 'queuer'
        ? 0.25
        : mode === 'long' && (behaviour === 'walk-away' || behaviour === 'late-confirmer')
          ? 1
          : behaviour === 'spammer'
            ? 0.8
            : 0.6;
  if (random.chance(burstShare)) return Math.min(random.exponential(1.5), 10);
  if (behaviour === 'snooper') return random.between(3, Math.min(60, last));
  return Math.max(0, Math.min(last, random.normal(random.pick(config.waves), 4)));
}

async function main(): Promise<void> {
  const client = new Client(env.apiUrl);
  const probe = encodeUserId(`chaos observer ${Date.now()}`);
  const health = await fetch(`${env.apiUrl}/health`, { headers: { 'x-user-id': probe } });
  if (!health.ok)
    throw new Error(`${env.apiUrl}/health answered ${health.status}: is the stack up?`);
  const events = (await (
    await fetch(`${env.apiUrl}/events`, { headers: { 'x-user-id': probe } })
  ).json()) as Event[];
  const event = events[0];
  if (!event) throw new Error('no event: did the seed run?');
  const readMap = async (): Promise<Seat[]> =>
    (await (
      await fetch(`${env.apiUrl}/events/${event.id}/seats`, { headers: { 'x-user-id': probe } })
    ).json()) as Seat[];
  const freeAtStart = (await readMap()).filter((s) => s.status === 'free').length;

  const random = new Random(seed);
  const runTag = Date.now().toString(36).slice(-4);
  const startedAt = new Date();
  const world = new World({
    client,
    eventId: event.id,
    mode,
    runTag,
    startAt: wallNow(),
    crowdSeconds: config.crowdSeconds,
  });

  const behaviours: Exclude<Behaviour, 'lookalike'>[] = [];
  const totalShare = SHARES.reduce((n, [, s]) => n + s, 0);
  for (const [b, share] of SHARES)
    for (let i = 0; i < Math.round((peopleCount * share) / totalShare); i++) behaviours.push(b);
  const people = random.shuffle(behaviours).map((b, i) => {
    const r = random.fork();
    const name = personName(r, runTag, i);
    const p = new Person(i, name.name, b, r, world);
    p.script = name.script;
    return p;
  });
  const [nfc, nfd] = lookalikeNames(runTag);
  const pair = [nfc, nfd].map((n, i) => {
    const p = new Person(people.length + i, n, 'lookalike', random.fork(), world);
    p.script = i === 0 ? 'Latin, é precomposed' : 'Latin, e + combining accent';
    return p;
  }) as [Person, Person];
  const everyone = [...people, ...pair];

  console.log(
    `chaos ${mode}: ${everyone.length} people over ${config.crowdSeconds} s against ${env.apiUrl}, seed ${seed}, tag ${runTag}; ${freeAtStart} of 500 seats free at start`,
  );
  if (freeAtStart < 500)
    console.log(
      '  (not a fresh stack: the checks still apply to every row, the crowd just finds fewer seats)',
    );

  const db = openDatabase();
  const checks = new Checks();
  const scriptErrors: string[] = [];
  let snapshots = 0;
  let snapshotting = false;
  const takeSnapshot = async (): Promise<void> => {
    if (snapshotting) return;
    snapshotting = true;
    try {
      const at = `${Math.round((wallNow() - world.startAt) / 1000)} s`;
      await snapshot(db, checks, at);
      snapshots++;
    } catch (error) {
      scriptErrors.push(`snapshot: ${String(error)}`);
    } finally {
      snapshotting = false;
    }
  };
  const snapshotTimer = setInterval(() => void takeSnapshot(), config.snapshotEvery * 1000);
  const progressTimer = setInterval(
    () => {
      const t = Math.round((wallNow() - world.startAt) / 1000);
      const answered = client.log.filter((e) => e.outcome === 'response').length;
      const booked = everyone.reduce((n, p) => n + p.stats.seatsBooked, 0);
      console.log(
        `  ${t} s: ${client.log.length} requests (${answered} answered), ${booked} seats booked`,
      );
    },
    mode === 'quick' ? 10_000 : 30_000,
  );

  const runFlow = async (p: Person, flow: () => Promise<void>, at: number): Promise<void> => {
    await sleep(world.startAt + at * 1000 - wallNow());
    try {
      await flow();
    } catch (error) {
      scriptErrors.push(
        `${p.label}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
      );
    }
  };
  await Promise.all([
    ...people.map((p) =>
      runFlow(
        p,
        () => FLOWS[p.behaviour as Exclude<Behaviour, 'lookalike'>](p),
        arrival(p.random, p.behaviour),
      ),
    ),
    runFlow(pair[0], () => lookalikes(pair[0], pair[1]), 0.2),
  ]);
  clearInterval(snapshotTimer);
  clearInterval(progressTimer);
  while (snapshotting) await sleep(50);
  const crowdDoneAt = wallNow();
  await takeSnapshot();

  console.log(
    `  crowd done after ${Math.round((crowdDoneAt - world.startAt) / 1000)} s; waiting for the workers to settle…`,
  );
  const settledInMs = await settle(db, Number(values.settle) * 1000);
  await takeSnapshot();
  const endMap = await readMap();
  const end = await readEndState(db);
  await db.destroy();

  finalChecks(checks, {
    world,
    log: client.log,
    end,
    map: endMap,
    settledInMs,
    users: new Set(everyone.map((p) => p.name)),
  });

  const text = report({
    mode,
    seed,
    runTag,
    apiUrl: env.apiUrl,
    startedAt,
    crowdSeconds: config.crowdSeconds,
    settledInMs,
    totalMs: wallNow() - world.startAt,
    snapshots,
    people: everyone,
    log: client.log,
    checks,
    world,
    endMap,
    end,
    scriptErrors,
  });
  console.log(`\n${text}`);
  writeFileSync(outFile, text);
  console.log(`(written to ${outFile})`);
  if (values.log !== undefined) {
    writeFileSync(values.log, client.log.map((e) => JSON.stringify(e)).join('\n'));
    console.log(`(every exchange written to ${values.log})`);
  }
  const failed = checks.failed().length > 0 || scriptErrors.length > 0;
  process.exit(failed ? 1 : 0);
}

await main();
