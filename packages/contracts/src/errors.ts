import { z } from 'zod';

/** Every error code the API answers with, and its HTTP status. */
export const ERROR_STATUS = {
  INVALID_REQUEST: 400,
  NOT_FOUND: 404,
  EVENT_NOT_FOUND: 404,
  HOLD_NOT_FOUND: 404,
  WAITLIST_ENTRY_NOT_FOUND: 404,
  WAITLIST_ENTRY_NOT_ACTIVE: 409,
  SEAT_UNAVAILABLE: 409,
  SEAT_GAP: 409,
  ACTIVE_HOLD_EXISTS: 409,
  ON_WAITLIST: 409,
  HOLD_EXPIRED: 409,
  HOLD_NOT_ACTIVE: 409,
  ALREADY_ON_WAITLIST: 409,
  SEATS_AVAILABLE: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS;

export const ERROR_CODES = Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]];

/** Extra fields some errors carry, next to `code` and `message`. */
export interface ErrorDetails {
  /** SEAT_UNAVAILABLE: the requested seats that are not free. */
  unavailable?: string[];
  /** SEAT_GAP: the seats the hold would leave alone in their row. */
  isolated?: string[];
  /** SEAT_GAP: for each row that breaks the rule, blocks in that row to take instead, best first. */
  alternatives?: string[][];
  /** RATE_LIMITED: also sent as the Retry-After header. */
  retryAfterSeconds?: number;
}

export const errorBodySchema = z.object({
  error: z.object({
    code: z.enum(ERROR_CODES),
    message: z.string(),
    unavailable: z.array(z.string()).optional(),
    isolated: z.array(z.string()).optional(),
    alternatives: z.array(z.array(z.string())).optional(),
    retryAfterSeconds: z.number().int().optional(),
  }),
});

export type ErrorBody = z.infer<typeof errorBodySchema>;

/**
 * A refusal with a known code. The server throws it; the API renders it as an error body, with
 * the message from `@app/i18n` and, when given, the `reason` after it.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly details: ErrorDetails;
  /** What exactly was wrong, in English, for a developer: `X-User-Id is missing`. */
  readonly reason: string | undefined;

  constructor(code: ErrorCode, details: ErrorDetails = {}, reason?: string) {
    super(reason === undefined ? code : `${code}: ${reason}`);
    this.name = 'AppError';
    this.code = code;
    this.details = details;
    this.reason = reason;
  }

  get status(): number {
    return ERROR_STATUS[this.code];
  }
}
