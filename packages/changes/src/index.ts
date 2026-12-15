import type { Redis } from 'ioredis';
import { z } from 'zod';

/**
 * What a committed transaction changed, carried to every API instance through Redis
 * (docs/decisions/live-updates.md). It names what to look at, never a state: each instance reads
 * the seats again from `seat_states` after the message arrives, so a late or reordered message
 * can never show an older state than the database's.
 */
export const CHANGES_CHANNEL = 'live:changes';

export const changesSchema = z.object({
  eventId: z.uuid(),
  /** Seats whose state may have changed (`B-4-7`). */
  seatIds: z.array(z.string()).default([]),
  /** Users whose own hold, offer or waitlist entry changed. */
  userIds: z.array(z.string()).default([]),
  /** Sections whose queue moved: the positions of those still waiting changed. */
  sections: z.array(z.string()).default([]),
});

export type Changes = z.output<typeof changesSchema>;

/**
 * Publishes after the commit, never inside the transaction: a rolled-back change is never
 * announced. Redis pub/sub delivers at most once; a lost message is caught up by the next change
 * of the same seat, or by a client's re-read when it reconnects.
 */
export async function publishChanges(
  redis: Redis,
  changes: { eventId: string } & Partial<Changes>,
): Promise<void> {
  const message: Changes = {
    eventId: changes.eventId,
    seatIds: unique(changes.seatIds ?? []),
    userIds: unique(changes.userIds ?? []),
    sections: unique(changes.sections ?? []),
  };
  if (message.seatIds.length + message.userIds.length + message.sections.length === 0) return;
  await redis.publish(CHANGES_CHANNEL, JSON.stringify(message));
}

/** A message from CHANGES_CHANNEL; undefined if it is not one. */
export function parseChanges(message: string): Changes | undefined {
  try {
    const parsed = changesSchema.safeParse(JSON.parse(message));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}
