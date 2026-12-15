import { randomUUID } from 'node:crypto';

import { AppError } from '@app/contracts';
import type { Redis } from 'ioredis';

/** R8: hold requests one user may send in any RATE_WINDOW_SECONDS, across every API instance. */
export const RATE_LIMIT = 10;
export const RATE_WINDOW_SECONDS = 60;

/** The Redis key of a user's window: a sorted set of request ids scored by Redis's own clock. */
export function rateKey(userId: string): string {
  return `holds:rate:${userId}`;
}

// One script, so counting and adding are one atomic step whichever instance runs it. The clock
// is Redis's (TIME), never the API server's. Returns 0 when counted, else the seconds until the
// oldest counted request leaves the window (at least 1).
const SLIDING_WINDOW = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local window = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[2]) then
  redis.call('ZADD', KEYS[1], now, ARGV[1])
  redis.call('PEXPIRE', KEYS[1], window)
  return 0
end
local oldest = tonumber(redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')[2])
return math.max(1, math.ceil((oldest + window - now) / 1000))
`;

/** Counts one hold request for the user, or throws RATE_LIMITED with the seconds to wait. */
export async function countHoldRequest(redis: Redis, userId: string): Promise<void> {
  const retryAfterSeconds = Number(
    await redis.eval(
      SLIDING_WINDOW,
      1,
      rateKey(userId),
      randomUUID(),
      RATE_LIMIT,
      RATE_WINDOW_SECONDS * 1000,
    ),
  );
  if (retryAfterSeconds > 0) throw new AppError('RATE_LIMITED', { retryAfterSeconds });
}
