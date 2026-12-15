import { rateKey } from '@app/holds';
import { Redis } from 'ioredis';

import { env } from './env.ts';

/** A direct connection to the stack's Redis. */
export function openRedis(): Redis {
  return new Redis(env.redisUrl, { connectionName: 'tests' });
}

/** Empties every user's rate-limit window (R8), so one test's requests never count in another's. */
export async function clearRateLimits(redis: Redis): Promise<void> {
  const keys = await redis.keys(rateKey('*'));
  if (keys.length > 0) await redis.del(...keys);
}
