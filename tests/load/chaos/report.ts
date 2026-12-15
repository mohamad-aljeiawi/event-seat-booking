import type { Seat } from '@app/contracts';

import type { Checks, EndState } from './checks.ts';
import { statusLabel, type Exchange } from './client.ts';
import { BEHAVIOURS, type Person } from './person.ts';
import type { Mode, World } from './world.ts';

export interface RunInfo {
  mode: Mode;
  seed: number;
  runTag: string;
  apiUrl: string;
  startedAt: Date;
  crowdSeconds: number;
  settledInMs: number | null;
  totalMs: number;
  snapshots: number;
  people: readonly Person[];
  log: readonly Exchange[];
  checks: Checks;
  world: World;
  endMap: readonly Seat[];
  end: EndState;
  scriptErrors: readonly string[];
}

const EVIDENCE_SHOWN = 15;

const duration = (ms: number): string => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] as number;
}

const ms = (n: number): string => `${Math.round(n)} ms`;

const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function report(r: RunInfo): string {
  const out: string[] = [];
  const failed = r.checks.failed();
  const verdict = failed.length === 0 && r.scriptErrors.length === 0 ? 'PASS' : 'FAIL';
  out.push('# Chaos load results', '');
  out.push(
    `**${verdict}**: ${r.mode} mode, seed \`${r.seed}\` (repeat with \`pnpm load:chaos ${r.mode} --seed ${r.seed}\`), run tag \`${r.runTag}\`.`,
    '',
    `- Started ${r.startedAt.toISOString()} against ${r.apiUrl} (nginx in front of both API instances).`,
    `- Crowd: ${r.people.length} people over ${r.crowdSeconds} s; ${r.log.length} requests; ${r.snapshots} database snapshots checked during the run.`,
    `- Settling: ${r.settledInMs === null ? 'did **not** finish before the timeout' : `the workers settled ${duration(r.settledInMs)} after the crowd stopped`}. Total run time ${duration(r.totalMs)}.`,
    `- The database clock was ${Math.round(r.world.skew())} ms ahead of this machine's (estimated from each hold's expiresAt).`,
    '',
  );

  out.push('## People by behaviour', '');
  out.push(
    '| behaviour | people | holds | offers received | bookings | seats booked | waitlist joins | found nothing free |',
  );
  out.push('|---|--:|--:|--:|--:|--:|--:|--:|');
  for (const b of BEHAVIOURS) {
    const group = r.people.filter((p) => p.behaviour === b);
    if (group.length === 0) continue;
    const sum = (f: (p: Person) => number): number => group.reduce((n, p) => n + f(p), 0);
    out.push(
      `| ${b} | ${group.length} | ${sum((p) => p.stats.holds)} | ${sum((p) => p.stats.offers)} | ${sum((p) => p.stats.bookings)} | ${sum((p) => p.stats.seatsBooked)} | ${sum((p) => p.stats.joins)} | ${sum((p) => (p.stats.soldOut ? 1 : 0))} |`,
    );
  }
  const scripts = new Map<string, number>();
  for (const p of r.people) scripts.set(p.script, (scripts.get(p.script) ?? 0) + 1);
  out.push(
    '',
    `Names: ${[...scripts]
      .sort((a, b) => b[1] - a[1])
      .map(([s, n]) => `${s} ${n}`)
      .join(', ')}.`,
    '',
  );

  out.push('## Requests by endpoint and status', '');
  out.push('| endpoint | requests | answers |');
  out.push('|---|--:|---|');
  const byEndpoint = new Map<string, Exchange[]>();
  for (const e of r.log) byEndpoint.set(e.endpoint, [...(byEndpoint.get(e.endpoint) ?? []), e]);
  for (const [endpoint, list] of byEndpoint) {
    const counts = new Map<string, number>();
    for (const e of list) counts.set(statusLabel(e), (counts.get(statusLabel(e)) ?? 0) + 1);
    const answers = [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([l, n]) => `${l} ×${n}`)
      .join(', ');
    out.push(`| ${endpoint} | ${list.length} | ${cell(answers)} |`);
  }
  const instances = new Map<string, number>();
  for (const e of r.log)
    if (e.instance) instances.set(e.instance, (instances.get(e.instance) ?? 0) + 1);
  out.push(
    '',
    `Answered by: ${[...instances].map(([i, n]) => `${i} ${n}`).join(', ') || 'no instance header seen'}. "cut" is a request this script aborted mid-flight on purpose.`,
    '',
  );

  out.push('## Response times', '');
  out.push('| endpoint | answered | p50 | p95 | p99 | max |');
  out.push('|---|--:|--:|--:|--:|--:|');
  const all: number[] = [];
  for (const [endpoint, list] of byEndpoint) {
    const times = list
      .filter((e) => e.outcome === 'response')
      .map((e) => (e.receivedAt as number) - e.sentAt)
      .sort((a, b) => a - b);
    all.push(...times);
    out.push(
      `| ${endpoint} | ${times.length} | ${ms(percentile(times, 0.5))} | ${ms(percentile(times, 0.95))} | ${ms(percentile(times, 0.99))} | ${ms(times[times.length - 1] ?? 0)} |`,
    );
  }
  all.sort((a, b) => a - b);
  out.push(
    `| **all** | ${all.length} | ${ms(percentile(all, 0.5))} | ${ms(percentile(all, 0.95))} | ${ms(percentile(all, 0.99))} | ${ms(all[all.length - 1] ?? 0)} |`,
    '',
  );

  out.push('## Checks', '');
  out.push('| | check | result |');
  out.push('|---|---|---|');
  for (const c of r.checks.results.values())
    out.push(
      `| ${c.id} | ${c.title}${c.required ? '' : ' *(extra)*'} | ${c.failures.length === 0 ? 'PASS' : `**FAIL** (${c.failures.length})`} |`,
    );
  if (r.scriptErrors.length > 0)
    out.push(`| | The script itself ran without errors | **FAIL** (${r.scriptErrors.length}) |`);
  out.push('');
  for (const c of r.checks.results.values()) {
    if (c.failures.length === 0 && c.notes.length === 0) continue;
    out.push(`### ${c.id}: ${c.failures.length === 0 ? 'PASS' : 'FAIL'}`, '');
    for (const n of c.notes) out.push(`- ${n}`);
    for (const f of c.failures.slice(0, EVIDENCE_SHOWN)) out.push(`- ${f}`);
    if (c.failures.length > EVIDENCE_SHOWN)
      out.push(`- … and ${c.failures.length - EVIDENCE_SHOWN} more`);
    out.push('');
  }
  if (r.scriptErrors.length > 0) {
    out.push('### Script errors', '');
    for (const e of r.scriptErrors.slice(0, EVIDENCE_SHOWN)) out.push(`- ${e}`);
    out.push('');
  }

  out.push(
    '## How the API answered where the docs allow more than one reading, or where it is worth seeing',
    '',
  );
  for (const [topic, answers] of [...r.world.readings].sort((a, b) => a[0].localeCompare(b[0]))) {
    const list = [...answers]
      .sort((a, b) => b[1] - a[1])
      .map(([a, n]) => `${a} ×${n}`)
      .join('; ');
    out.push(`- ${topic}: ${list}`);
  }
  out.push('');

  out.push('## The venue at the end', '');
  const seatCounts = new Map<string, number>();
  for (const s of r.endMap) seatCounts.set(s.status, (seatCounts.get(s.status) ?? 0) + 1);
  const entryCounts = new Map<string, number>();
  for (const w of r.end.entries) entryCounts.set(w.status, (entryCounts.get(w.status) ?? 0) + 1);
  const holdCounts = new Map<string, number>();
  for (const h of r.end.holds) holdCounts.set(h.status, (holdCounts.get(h.status) ?? 0) + 1);
  const offers = r.end.holds.filter((h) => h.waitlist_entry_id !== null);
  const offerCounts = new Map<string, number>();
  for (const h of offers) offerCounts.set(h.status, (offerCounts.get(h.status) ?? 0) + 1);
  const fmt = (m: Map<string, number>): string =>
    [...m].map(([k, n]) => `${k.toLowerCase()} ${n}`).join(', ') || 'none';
  out.push(`- Seats, as an outsider sees the map: ${fmt(seatCounts)}.`);
  out.push(`- Holds in the database: ${fmt(holdCounts)}.`);
  out.push(`- Waitlist offers: ${offers.length} (${fmt(offerCounts)}).`);
  out.push(`- Waitlist entries: ${fmt(entryCounts)}.`);
  out.push(`- Bookings: ${r.end.bookings.length}.`, '');
  return out.join('\n');
}
