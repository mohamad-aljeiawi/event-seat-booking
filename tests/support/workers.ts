import { createSettlementQueue, type SettlementQueue } from '@app/settlement';
import { Redis } from 'ioredis';

import { env } from './env.ts';

export interface Workers {
  /** The settle-holds queue, for adding jobs as the API does. */
  queue: SettlementQueue;
  /** Stops the running workers taking new jobs, and waits for the ones they are running. */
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
  return {
    queue,
    async pause() {
      await queue.pause();
      while ((await queue.getActiveCount()) > 0) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
    resume: () => queue.resume(),
    async close() {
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
