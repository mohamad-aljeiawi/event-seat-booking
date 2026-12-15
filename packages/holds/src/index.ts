import { checkGaps } from '@app/booking';
import { publishChanges } from '@app/changes';
import {
  AppError,
  createHoldRequestSchema,
  type ConfirmHoldResponse,
  type CreateHoldResponse,
  type ErrorBody,
} from '@app/contracts';
import type { Db } from '@app/database';
import { findEvent } from '@app/events';
import { endHold, lockSeats, lockUser, openHold } from '@app/seats';
import { enqueueExpiry, enqueueSettle, type SettlementQueue } from '@app/settlement';
import type { Redis } from 'ioredis';

import {
  insertBooking,
  selectClaimedSeatIds,
  selectHasLiveHold,
  selectHoldEvent,
  selectHoldStatus,
  selectIsWaiting,
  selectUnknownSeatIds,
} from './data.ts';
import { respond, type Reply } from './respond.ts';

export { RATE_LIMIT, RATE_WINDOW_SECONDS, rateKey } from './rate-limit.ts';
export { IDEMPOTENCY_TTL_HOURS, type Reply } from './respond.ts';

export interface HoldsDeps {
  db: Db;
  redis: Redis;
  queue: SettlementQueue;
  /** The API's rendering of a refusal, stored as a key's first response when it is one (R9). */
  renderError(error: AppError): ErrorBody;
  /** A hand-off to the workers that failed after the commit; the sweep recovers the hold. */
  onHandOffError(holdId: string, error: unknown): void;
  /** A change not announced to the live streams after the commit (docs/decisions/live-updates.md). */
  onPublishError(error: unknown): void;
}

/**
 * `POST /events/:eventId/holds`. Counted against R8 (a replay is not), idempotent with a key
 * (R9). `body` is the raw request body: an invalid one is a hold request too, and counts.
 */
export async function createHold(
  deps: HoldsDeps,
  input: { eventId: string; userId: string; idempotencyKey?: string; body: unknown },
): Promise<Reply> {
  const { eventId, userId, body } = input;
  const answer = await respond(
    deps,
    {
      userId,
      key: input.idempotencyKey,
      request: { method: 'POST', path: `/events/${eventId}/holds`, body },
      rateLimited: true,
    },
    async (tx) => ({ status: 201, body: await holdSeats(tx, eventId, userId, body) }),
  );
  if (!answer.replayed && answer.status === 201) {
    const { holdId, seatIds } = answer.body as CreateHoldResponse;
    await announce(deps, { eventId, seatIds, userIds: [userId] });
    await enqueueExpiry(deps.queue, deps.db, holdId).catch((error: unknown) =>
      deps.onHandOffError(holdId, error),
    );
  }
  return answer;
}

/** `POST /holds/:holdId/confirm`: the hold becomes a booking (R5). Idempotent with a key (R9). */
export async function confirmHold(
  deps: HoldsDeps,
  input: { holdId: string; userId: string; idempotencyKey?: string },
): Promise<Reply> {
  const { holdId, userId } = input;
  let eventId: string | undefined;
  const answer = await respond(
    deps,
    {
      userId,
      key: input.idempotencyKey,
      request: { method: 'POST', path: `/holds/${holdId}/confirm` },
      rateLimited: false,
    },
    async (tx) => {
      const booking = await confirm(tx, holdId, userId);
      eventId = await selectHoldEvent(tx, holdId);
      return { status: 200, body: booking };
    },
  );
  if (!answer.replayed && answer.status === 200 && eventId !== undefined) {
    const { seatIds } = answer.body as ConfirmHoldResponse;
    await announce(deps, { eventId, seatIds, userIds: [userId] });
  }
  return answer;
}

/**
 * `DELETE /holds/:holdId` (R6): the seats are free (or held back for the queue) when this
 * returns, by `seat_states`; the workers then release them and make an offer.
 */
export async function cancelHold(
  deps: HoldsDeps,
  input: { holdId: string; userId: string },
): Promise<void> {
  const { holdId, userId } = input;
  const cancelled = await deps.db.transaction().execute(async (tx) => {
    await lockUser(tx, userId);
    const ended = await endHold(tx, { holdId, userId }, 'CANCELLED');
    // ASSUMPTIONS 1.4: a hold the clock has passed is no longer active, marked or not.
    if (!ended.ok)
      throw new AppError(ended.reason === 'NOT_FOUND' ? 'HOLD_NOT_FOUND' : 'HOLD_NOT_ACTIVE');
    return {
      eventId: await selectHoldEvent(tx, holdId),
      seatIds: await selectClaimedSeatIds(tx, holdId),
    };
  });
  if (cancelled.eventId !== undefined)
    await announce(deps, {
      eventId: cancelled.eventId,
      seatIds: cancelled.seatIds,
      userIds: [userId],
    });
  await enqueueSettle(deps.queue, 'cancel', holdId).catch((error: unknown) =>
    deps.onHandOffError(holdId, error),
  );
}

/** After the commit: the change, to every live stream. A failure never fails the request. */
async function announce(
  deps: HoldsDeps,
  changes: { eventId: string; seatIds: string[]; userIds: string[] },
): Promise<void> {
  await publishChanges(deps.redis, changes).catch((error: unknown) => deps.onPublishError(error));
}

async function holdSeats(
  tx: Db,
  eventId: string,
  userId: string,
  body: unknown,
): Promise<CreateHoldResponse> {
  if ((await findEvent(tx, eventId)) === undefined) throw new AppError('EVENT_NOT_FOUND');
  const parsed = createHoldRequestSchema.safeParse(body);
  if (!parsed.success)
    throw new AppError(
      'INVALID_REQUEST',
      {},
      `body: ${parsed.error.issues.map((i) => [...i.path, i.message].join(': ')).join('; ')}`,
    );
  const { seatIds } = parsed.data;
  // A request that is wrong in itself says so before anything about the user or the seats: every
  // 400 comes before any 409 (docs/decisions/hold-check-order.md).
  const unknown = await selectUnknownSeatIds(tx, eventId, seatIds);
  if (unknown.length > 0)
    throw new AppError('INVALID_REQUEST', {}, `unknown seat ids: ${unknown.join(', ')}`);

  if (await selectIsWaiting(tx, eventId, userId)) throw new AppError('ON_WAITLIST');
  if (await selectHasLiveHold(tx, eventId, userId)) throw new AppError('ACTIVE_HOLD_EXISTS');

  // Every seat of the rows the selection touches, locked: the gap rule reads them, and two holds
  // that are each fine alone cannot leave an isolated seat together.
  const rows = await lockSeats(tx, eventId, { rowsOf: seatIds });
  const selected = rows.filter((s) => seatIds.includes(s.seatId));

  // A seat that is not free is SEAT_UNAVAILABLE, from openHold (R3); the gap rule reads free seats.
  if (selected.every((s) => s.free)) {
    const gaps = checkGaps(rows, selected);
    if (!gaps.ok)
      throw new AppError('SEAT_GAP', { isolated: gaps.isolated, alternatives: gaps.alternatives });
  }

  const opened = await openHold(tx, { eventId, userId, seats: selected });
  return {
    holdId: opened.holdId,
    seatIds: opened.seatIds,
    status: 'active',
    expiresAt: opened.expiresAt.toISOString(),
  };
}

async function confirm(tx: Db, holdId: string, userId: string): Promise<ConfirmHoldResponse> {
  const ended = await endHold(tx, { holdId, userId }, 'CONFIRMED');
  if (!ended.ok) {
    if (ended.reason === 'NOT_FOUND') throw new AppError('HOLD_NOT_FOUND');
    if (ended.reason === 'EXPIRED' || (await selectHoldStatus(tx, holdId)) === 'EXPIRED')
      throw new AppError('HOLD_EXPIRED');
    throw new AppError('HOLD_NOT_ACTIVE');
  }
  const bookingId = await insertBooking(tx, holdId);
  return { bookingId, seatIds: await selectClaimedSeatIds(tx, holdId) };
}
