import {
  createSettlementQueue,
  PAUSE_LEASE_MS,
  pauseSettlement,
  renewPause,
  resumeSettlement,
  type SettlementQueue,
} from '@app/settlement';
import { Redis } from 'ioredis';

import { env } from './env.ts';

/** How often a paused test renews its lease: well inside PAUSE_LEASE_MS. */
const RENEW_EVERY_MS = PAUSE_LEASE_MS / 5;

export interface Workers {
  /** The settle-holds queue, for adding jobs as the API does. */
  queue: SettlementQueue;
  redis: Redis;
  /**
   * Stops the running workers taking new jobs, and waits for the ones they are running. The
   * pause is leased and renewed while this process lives: if the run is killed, the workers
   * resume by themselves within PAUSE_LEASE_MS.
   */
  pause(): Promise<void>;
  resume(): Promise<void>;
  close(): Promise<void>;
}

/**
 * The workers `docker compose up` started, reached through their queue. A test that reads a hold
 * the sweep would settle (ended `SWEEP_GRACE_SECONDS` ago or more) pauses them first, so the
 * state it reads is the one it wrote; it runs worker logic itself with `@app/release`.
 */
export function connectWorkers(): Workers {
  const redis = new Redis(env.redisUrl, { maxRetriesPerRequest: null });
  const queue = createSettlementQueue(redis);
  let renewing: NodeJS.Timeout | undefined;
  const stopRenewing = () => {
    clearInterval(renewing);
    renewing = undefined;
  };
  return {
    queue,
    redis,
    async pause() {
      await pauseSettlement(queue, redis);
      stopRenewing();
      renewing = setInterval(() => void renewPause(redis).catch(() => {}), RENEW_EVERY_MS);
      while ((await queue.getActiveCount()) > 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    async resume() {
      stopRenewing();
      await resumeSettlement(queue, redis);
    },
    async close() {
      stopRenewing();
      await queue.close();
      redis.disconnect();
    },
  };
}

/** Polls until `check` returns a value other than undefined, or fails after `timeoutMs`. */
export async function waitFor<T>(
  check: () => Promise<T | undefined>,
  timeoutMs: number,
  what: string,
): Promise<T> {
  const started = performance.now();
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (performance.now() - started > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
