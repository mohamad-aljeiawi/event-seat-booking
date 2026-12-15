import type { Db } from '@app/database';
import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import type { Redis } from 'ioredis';
import { z } from 'zod';

import { selectExpiryDelay, selectUnsettled } from './data.ts';

/**
 * The hand-off from "a hold ended" to the workers (docs/decisions/settlement-hand-off.md).
 *
 * The database is the truth: a hold has ended when `seat_states` says so, whether or not any job
 * exists. A job only says "look at this hold now". Settling a hold is one transaction that is
 * safe to repeat, so two jobs for one hold, or a job retried after a crash, change it once.
 */
export const SETTLEMENT_QUEUE = 'settle-holds';

/** Settle one hold: expire it if the clock has passed it, then release its seats under R7. */
export const SETTLE_JOB = 'settle-hold';

/** Find unsettled holds and add a `recover` job for each. Repeats every SWEEP_EVERY_MS. */
export const SWEEP_JOB = 'sweep';
export const SWEEP_SCHEDULER_ID = 'sweep-ended-holds';
export const SWEEP_EVERY_MS = 5_000;

/** A hold the sweep picks up has ended at least this long ago: its own job had its chance. */
export const SWEEP_GRACE_SECONDS = 5;
export const SWEEP_BATCH = 500;

export const settleJobSchema = z.object({ holdId: z.uuid() });
export type SettleJob = z.infer<typeof settleJobSchema>;

/** Why a settle job exists. Part of its id, so each cause adds at most one job per hold. */
export type SettleReason = 'expire' | 'cancel' | 'recover';

/** `expire-<holdId>`. BullMQ refuses `:` in a custom id. */
export function settleJobId(reason: SettleReason, holdId: string): string {
  return `${reason}-${holdId}`;
}

/**
 * Retries cover a failure inside the transaction (it rolled back, so a retry starts clean). A
 * finished or failed job is removed: its id is then free for the sweep to add the hold again.
 */
export const SETTLE_JOB_OPTIONS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 500 },
  removeOnComplete: true,
  removeOnFail: true,
} as const satisfies JobsOptions;

export type SettlementQueue = Queue;

export function createSettlementQueue(connection: ConnectionOptions): SettlementQueue {
  return new Queue(SETTLEMENT_QUEUE, { connection });
}

/**
 * After the transaction that created a hold commits: a job delayed until the hold's expiry,
 * measured by the database clock. If this call is lost, the sweep finds the hold anyway.
 */
export async function enqueueExpiry(queue: SettlementQueue, db: Db, holdId: string): Promise<void> {
  const delay = await selectExpiryDelay(db, holdId);
  if (delay === undefined) return;
  await queue.add(SETTLE_JOB, { holdId } satisfies SettleJob, {
    ...SETTLE_JOB_OPTIONS,
    jobId: settleJobId('expire', holdId),
    delay,
  });
}

/** After the transaction that cancelled a hold commits (`cancel`), or from the sweep (`recover`). */
export async function enqueueSettle(
  queue: SettlementQueue,
  reason: Exclude<SettleReason, 'expire'>,
  holdId: string,
): Promise<void> {
  await queue.add(SETTLE_JOB, { holdId } satisfies SettleJob, {
    ...SETTLE_JOB_OPTIONS,
    jobId: settleJobId(reason, holdId),
  });
}

/** The recovery query: holds whose seats a lost or crashed job has left behind. */
export function holdsAwaitingSettlement(db: Db, limit = SWEEP_BATCH): Promise<string[]> {
  return selectUnsettled(db, SWEEP_GRACE_SECONDS, limit);
}

/**
 * For a settle job that ran before the hold's expiry (the queue's clock is not the database's):
 * the milliseconds still to wait, by the database clock. 0 once due; undefined if no such hold.
 */
export function expiryDelayMs(db: Db, holdId: string): Promise<number | undefined> {
  return selectExpiryDelay(db, holdId);
}

/**
 * A pause of every worker lasts only while its lease lives: whoever pauses renews it, and a
 * worker that finds the queue paused with no lease resumes it. A pauser that dies (a test run
 * killed half-way) never leaves the workers paused for longer than the lease.
 */
export const PAUSE_LEASE_KEY = `${SETTLEMENT_QUEUE}:pause-lease`;
export const PAUSE_LEASE_MS = 5_000;
/** How often a worker looks for a pause whose lease has ended. */
export const PAUSE_CHECK_MS = 1_000;

/** Pauses the queue for every worker, under a lease of `leaseMs`; renew it with `renewPause`. */
export async function pauseSettlement(
  queue: SettlementQueue,
  redis: Redis,
  leaseMs = PAUSE_LEASE_MS,
): Promise<void> {
  await redis.set(PAUSE_LEASE_KEY, '1', 'PX', leaseMs);
  await queue.pause();
}

/** Extends a live lease. A lease that has already ended stays ended: the workers have resumed. */
export async function renewPause(redis: Redis, leaseMs = PAUSE_LEASE_MS): Promise<void> {
  await redis.set(PAUSE_LEASE_KEY, '1', 'PX', leaseMs, 'XX');
}

/** Ends the pause now: the lease, then the queue's pause. */
export async function resumeSettlement(queue: SettlementQueue, redis: Redis): Promise<void> {
  await redis.del(PAUSE_LEASE_KEY);
  await queue.resume();
}

/** For the workers, every PAUSE_CHECK_MS: resumes a pause with no lease. True if it did. */
export async function resumeUnleasedPause(queue: SettlementQueue, redis: Redis): Promise<boolean> {
  if (!(await queue.isPaused())) return false;
  if ((await redis.exists(PAUSE_LEASE_KEY)) === 1) return false;
  await queue.resume();
  return true;
}
