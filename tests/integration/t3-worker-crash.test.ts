import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import type { Db } from '@app/database';
import { settleHold, type SettleWrite } from '@app/release';
import { sql } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seededEventId } from '../support/api.ts';
import { openDatabase, resetBookingState } from '../support/db.ts';
import { CRASH_EXIT_CODE } from '../support/crashing-worker.ts';
import { seedHold, seedWaitingEntry } from '../support/holds.ts';
import {
  bookSectionExcept,
  entryOutcomes,
  r7Violations,
  seatRange,
  settlementSnapshot,
} from '../support/offers.ts';
import { connectWorkers, type Workers } from '../support/workers.ts';

class WorkerCrash extends Error {}

const CRASHING_WORKER = fileURLToPath(new URL('../support/crashing-worker.ts', import.meta.url));

/** Runs a worker process that settles the hold and dies after its nth write: its exit and stderr. */
function crashAfterWrite(
  holdId: string,
  n: number,
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CRASHING_WORKER, holdId, String(n)]);
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

/** Every write of the scene below, in order: the crash points. */
const WRITES: SettleWrite[] = [
  'expire',
  'release',
  'open-offer',
  'mark-offered',
  'open-offer',
  'mark-offered',
];

// T3: a worker crashes in the middle of giving released seats to the waitlist, then restarts.
// The docker workers are paused; the worker here is a real process that exits after a chosen
// write with its transaction open, as a crashed one does. The restart is two workers at once.
describe('T3: a worker crashes while offering released seats', () => {
  let db: Db;
  let workers: Workers;
  let eventId: string;

  beforeAll(async () => {
    db = openDatabase();
    workers = connectWorkers();
    await workers.pause();
    eventId = await seededEventId();
  });
  beforeEach(() => resetBookingState(db));
  afterAll(async () => {
    await resetBookingState(db);
    await workers.resume();
    await workers.close();
    await db.destroy();
  });

  /**
   * Section D full but for D-9-1 and the 5 seats of a hold the clock has just passed. The queue:
   * ann wants 2, bob 6, cara 3. Releasing gives 6 free seats: ann gets 2, bob no longer fits and
   * keeps his place, cara gets 3, and D-9-1 stays on sale.
   */
  async function scene(): Promise<string> {
    const held = seatRange('D-4-3', 'D-4-7');
    await bookSectionExcept(db, eventId, 'D', [...held, 'D-9-1']);
    const holdId = await seedHold(db, {
      eventId,
      userId: 'holder',
      seatIds: held,
      expiresInSeconds: -1,
    });
    for (const [userId, count] of [
      ['ann', 2],
      ['bob', 6],
      ['cara', 3],
    ] as const) {
      await seedWaitingEntry(db, { eventId, userId, section: 'D', count });
    }
    return holdId;
  }

  async function expectSettledOnce(holdId: string) {
    expect(await entryOutcomes(db, eventId)).toEqual([
      {
        user: 'ann',
        status: 'OFFERED',
        position: null,
        offered: ['D-4-3', 'D-4-4'],
        offerStatus: 'ACTIVE',
      },
      { user: 'bob', status: 'WAITING', position: 1, offered: null, offerStatus: null },
      {
        user: 'cara',
        status: 'OFFERED',
        position: null,
        offered: ['D-4-5', 'D-4-6', 'D-4-7'],
        offerStatus: 'ACTIVE',
      },
    ]);
    expect(await r7Violations(db)).toEqual({ seats: [], entries: [] });
    const { rows } = await sql<{ status: string; claims: number }>`
      select status::text, (select count(*)::integer from hold_seats where hold_id = h.id) as claims
      from holds h where id = ${holdId}::uuid`.execute(db);
    expect(rows[0]).toEqual({ status: 'EXPIRED', claims: 0 });
  }

  /** Two workers restart and run the job at once, as BullMQ's retry and the sweep can. */
  async function restart(holdId: string) {
    const runs = await Promise.all([settleHold(db, holdId), settleHold(db, holdId)]);
    const worked = runs.filter((r) => r.status === 'done' && r.released.length > 0);
    expect(worked).toHaveLength(1);
  }

  it.each(WRITES.map((write, i) => ({ n: i + 1, write })))(
    'crash after write $n ($write): nothing is kept, and the restart offers each seat once',
    async ({ n }) => {
      const holdId = await scene();
      const before = await settlementSnapshot(db);

      expect(await crashAfterWrite(holdId, n)).toEqual({ code: CRASH_EXIT_CODE, stderr: '' });
      expect(await settlementSnapshot(db)).toEqual(before);

      await restart(holdId);
      await expectSettledOnce(holdId);
      // A third run, as a late duplicate job: changes nothing.
      const after = await settlementSnapshot(db);
      expect(await settleHold(db, holdId)).toEqual({ status: 'done', released: [], offers: [] });
      expect(await settlementSnapshot(db)).toEqual(after);
    },
  );

  it('a second worker waits on the locks while the first is mid-way, then does the work once', async () => {
    const holdId = await scene();
    let reached!: () => void;
    const atFirstOffer = new Promise<void>((resolve) => (reached = resolve));
    let crash!: () => void;
    const crashNow = new Promise<void>((resolve) => (crash = resolve));

    const first = settleHold(db, holdId, {
      afterWrite: async (write) => {
        if (write !== 'open-offer') return;
        reached();
        await crashNow;
        throw new WorkerCrash('crashed holding the locks');
      },
    });
    await atFirstOffer;
    const second = settleHold(db, holdId);
    await new Promise((resolve) => setTimeout(resolve, 300));
    crash();

    await expect(first).rejects.toBeInstanceOf(WorkerCrash);
    const done = await second;
    expect(done.status === 'done' && done.offers.map((o) => o.seatIds)).toEqual([
      ['D-4-3', 'D-4-4'],
      ['D-4-5', 'D-4-6', 'D-4-7'],
    ]);
    await expectSettledOnce(holdId);
  });
});
