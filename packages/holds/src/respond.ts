import { createHash } from 'node:crypto';

import { AppError, type ErrorBody, type ErrorCode } from '@app/contracts';
import type { Db } from '@app/database';
import { lockUser } from '@app/seats';
import type { Redis } from 'ioredis';

import { rollbackToSavepoint, savepoint, selectRecord, upsertRecord } from './data.ts';
import { countHoldRequest } from './rate-limit.ts';

/** R9: how long a key's first response is replayed, by the database clock. */
export const IDEMPOTENCY_TTL_HOURS = 24;

/** An HTTP answer: the status and the exact body. */
export interface Reply {
  status: number;
  body: unknown;
}

export interface RespondDeps {
  db: Db;
  redis: Redis;
  /** The API's rendering of a refusal, so a stored refusal replays exactly as it was sent. */
  renderError(error: AppError): ErrorBody;
}

export interface UserRequest {
  userId: string;
  /** The Idempotency-Key header, when sent. */
  key: string | undefined;
  /** What makes two requests the same: the method, the path and the body. */
  request: { method: string; path: string; body?: unknown };
  /** R8: count it against the user's hold requests. */
  rateLimited: boolean;
}

export interface Answer extends Reply {
  /** True when this is a key's first response sent again: nothing ran. */
  replayed: boolean;
}

// Refusals that are not an answer to the request itself, so never the response a key replays:
// the request was not processed (RATE_LIMITED), it was another request (IDEMPOTENCY_KEY_REUSED),
// or it failed (INTERNAL_ERROR, and any error that is not an AppError).
const NOT_STORED: readonly ErrorCode[] = [
  'RATE_LIMITED',
  'IDEMPOTENCY_KEY_REUSED',
  'INTERNAL_ERROR',
];

/**
 * Runs a user's request in one transaction that takes the per-user lock first, with R8 and R9
 * around it. A refusal (`AppError`) becomes the reply; anything else is thrown.
 *
 * With an Idempotency-Key, looking up the key, running the request and storing its reply all
 * happen under the user's lock, and a key belongs to one user: a second request with the same key
 * waits for the first to commit, then finds its reply. Two can never both run. The request runs
 * inside a savepoint, so a refusal stores its reply and leaves nothing else behind.
 */
export async function respond(
  deps: RespondDeps,
  req: UserRequest,
  run: (tx: Db) => Promise<Reply>,
): Promise<Answer> {
  const { key } = req;
  if (key === undefined) {
    if (req.rateLimited) await countHoldRequest(deps.redis, req.userId);
    try {
      const reply = await deps.db.transaction().execute(async (tx) => {
        await lockUser(tx, req.userId);
        return run(tx);
      });
      return { ...reply, replayed: false };
    } catch (error) {
      if (isStored(error)) return { ...refusal(deps, error), replayed: false };
      throw error;
    }
  }

  const requestHash = hashRequest(req.request);
  return deps.db.transaction().execute(async (tx) => {
    await lockUser(tx, req.userId);
    const first = await selectRecord(tx, req.userId, key, IDEMPOTENCY_TTL_HOURS);
    if (first !== undefined && first.request_hash === requestHash)
      return { status: first.response_status, body: first.response_body, replayed: true };
    if (req.rateLimited) await countHoldRequest(deps.redis, req.userId);
    if (first !== undefined) throw new AppError('IDEMPOTENCY_KEY_REUSED');

    await savepoint(tx);
    let reply: Reply;
    try {
      reply = await run(tx);
    } catch (error) {
      if (!isStored(error)) throw error;
      await rollbackToSavepoint(tx);
      reply = refusal(deps, error);
    }
    await upsertRecord(tx, { userId: req.userId, key, requestHash, ...reply });
    return { ...reply, replayed: false };
  });
}

function isStored(error: unknown): error is AppError {
  return error instanceof AppError && !NOT_STORED.includes(error.code);
}

function refusal(deps: RespondDeps, error: AppError): Reply {
  return { status: error.status, body: deps.renderError(error) };
}

function hashRequest(request: UserRequest['request']): string {
  return createHash('sha256')
    .update(JSON.stringify([request.method, request.path, canonical(request.body ?? null)]))
    .digest('hex');
}

/** The same JSON whatever the order of its keys: `{a, b}` and `{b, a}` are one body. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object' && value !== null)
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => [k, canonical(v)]),
    );
  return value;
}
