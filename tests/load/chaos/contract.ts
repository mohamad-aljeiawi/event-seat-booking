import {
  confirmHoldResponseSchema,
  createHoldResponseSchema,
  ERROR_STATUS,
  errorBodySchema,
  eventListSchema,
  meResponseSchema,
  seatListSchema,
  waitlistEntrySchema,
  type ErrorCode,
} from '@app/contracts';
import type { Endpoint, Exchange } from './client.ts';

interface Schema {
  safeParse(value: unknown): { success: true } | { success: false; error: { message: string } };
}

const SUCCESS: Record<Endpoint, { status: number; schema: Schema | null }> = {
  'GET /events': { status: 200, schema: eventListSchema },
  'GET /events/:id/seats': { status: 200, schema: seatListSchema },
  'GET /me': { status: 200, schema: meResponseSchema },
  'POST /events/:id/holds': { status: 201, schema: createHoldResponseSchema },
  'POST /holds/:id/confirm': { status: 200, schema: confirmHoldResponseSchema },
  'DELETE /holds/:id': { status: 204, schema: null },
  'POST /events/:id/waitlist': { status: 201, schema: waitlistEntrySchema },
  'DELETE /waitlist/:id': { status: 204, schema: null },
  other: { status: 200, schema: null },
};

/** Every code an endpoint may answer, from the brief and the table in ASSUMPTIONS 5. */
export const CODES_BY_ENDPOINT: Record<Endpoint, readonly ErrorCode[]> = {
  'GET /events': ['INVALID_REQUEST'],
  'GET /events/:id/seats': ['INVALID_REQUEST', 'EVENT_NOT_FOUND'],
  'GET /me': ['INVALID_REQUEST'],
  'POST /events/:id/holds': [
    'INVALID_REQUEST',
    'EVENT_NOT_FOUND',
    'SEAT_UNAVAILABLE',
    'SEAT_GAP',
    'ACTIVE_HOLD_EXISTS',
    'ON_WAITLIST',
    'IDEMPOTENCY_KEY_REUSED',
    'RATE_LIMITED',
  ],
  'POST /holds/:id/confirm': [
    'INVALID_REQUEST',
    'HOLD_NOT_FOUND',
    'HOLD_EXPIRED',
    'HOLD_NOT_ACTIVE',
    'IDEMPOTENCY_KEY_REUSED',
  ],
  'DELETE /holds/:id': ['INVALID_REQUEST', 'HOLD_NOT_FOUND', 'HOLD_NOT_ACTIVE'],
  'POST /events/:id/waitlist': [
    'INVALID_REQUEST',
    'EVENT_NOT_FOUND',
    'ALREADY_ON_WAITLIST',
    'SEATS_AVAILABLE',
    'ACTIVE_HOLD_EXISTS',
  ],
  'DELETE /waitlist/:id': [
    'INVALID_REQUEST',
    'WAITLIST_ENTRY_NOT_FOUND',
    'WAITLIST_ENTRY_NOT_ACTIVE',
  ],
  other: ['NOT_FOUND', 'INVALID_REQUEST'],
};

/** What a well-formed request about the person's own things may get: no 400, no 404. */
export function normalOutcomes(endpoint: Endpoint): string[] {
  const success = String(SUCCESS[endpoint].status);
  const codes = CODES_BY_ENDPOINT[endpoint].filter(
    (c) => !['INVALID_REQUEST', 'EVENT_NOT_FOUND', 'HOLD_NOT_FOUND', 'NOT_FOUND'].includes(c),
  );
  return [success, ...codes.map((c) => `${ERROR_STATUS[c]} ${c}`)];
}

export function successStatus(endpoint: Endpoint): number {
  return SUCCESS[endpoint].status;
}

/**
 * Whether a response keeps the contract: a known status, the brief's body shape, a code this
 * endpoint may answer with its own status, and the fields some codes must carry. Null when it does.
 */
export function contractProblem(e: Exchange, json: unknown): string | null {
  if (e.outcome === 'cut') return null;
  if (e.outcome === 'network-error') return `no response: ${e.error ?? 'unknown'}`;
  const status = e.status as number;
  if (status >= 500) return `${status} from the server`;
  const success = SUCCESS[e.endpoint];
  if (status === success.status && status < 300) {
    if (success.schema === null) return null;
    const parsed = success.schema.safeParse(json);
    if (!parsed.success)
      return `${status} body does not match the contract: ${parsed.error.message}`;
    if (e.endpoint === 'POST /events/:id/waitlist') {
      const entry = json as { status: string; position: number | null };
      if (entry.status !== 'waiting' || entry.position === null)
        return `201 entry is ${entry.status} with position ${entry.position}`;
    }
    return null;
  }
  const parsed = errorBodySchema.safeParse(json);
  if (!parsed.success) return `${status} without the brief's error body`;
  const { code } = parsed.data.error;
  if (ERROR_STATUS[code] !== status) return `${code} sent with status ${status}`;
  if (!CODES_BY_ENDPOINT[e.endpoint].includes(code))
    return `${code} is not a code of ${e.endpoint}`;
  if (code === 'RATE_LIMITED' && !/^\d+$/.test(e.retryAfter ?? ''))
    return `429 with Retry-After ${JSON.stringify(e.retryAfter)}`;
  if (code === 'SEAT_UNAVAILABLE') {
    const unavailable = parsed.data.error.unavailable;
    const requested = requestedSeats(e);
    if (!unavailable || unavailable.length === 0) return 'SEAT_UNAVAILABLE without "unavailable"';
    if (requested && unavailable.some((s) => !requested.includes(s)))
      return `SEAT_UNAVAILABLE lists seats that were not requested: ${unavailable.join(', ')}`;
  }
  return null;
}

export function requestedSeats(e: Exchange): string[] | undefined {
  if (e.endpoint !== 'POST /events/:id/holds' || e.body === undefined) return undefined;
  try {
    const body = JSON.parse(e.body) as { seatIds?: unknown };
    return Array.isArray(body.seatIds) ? (body.seatIds as string[]) : undefined;
  } catch {
    return undefined;
  }
}
