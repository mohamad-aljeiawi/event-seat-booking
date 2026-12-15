import {
  confirmHoldResponseSchema,
  createHoldResponseSchema,
  encodeUserId,
  errorBodySchema,
  HEADERS,
  meResponseSchema,
  seatListSchema,
  waitlistEntrySchema,
  type ConfirmHoldResponse,
  type CreateHoldResponse,
  type ErrorCode,
  type ErrorDetails,
  type MeResponse,
  type Seat,
  type WaitlistEntry,
} from '@app/contracts';

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false };
}

/** An error the API answered with: its code and the details the page shows. */
export interface ApiError {
  code: ErrorCode;
  details: ErrorDetails;
}

/** The outcome of one call. `network`: no answer arrived, so the outcome is unknown. */
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; kind: 'error'; status: number; error: ApiError }
  | { ok: false; kind: 'network' };

export interface Api {
  seats(eventId: string): Promise<ApiResult<Seat[]>>;
  me(): Promise<ApiResult<MeResponse>>;
  createHold(
    eventId: string,
    seatIds: string[],
    key: string,
  ): Promise<ApiResult<CreateHoldResponse>>;
  confirmHold(holdId: string, key: string): Promise<ApiResult<ConfirmHoldResponse>>;
  cancelHold(holdId: string): Promise<ApiResult<null>>;
  joinWaitlist(eventId: string, section: string, count: number): Promise<ApiResult<WaitlistEntry>>;
  leaveWaitlist(entryId: string): Promise<ApiResult<null>>;
}

/** The API as `name` calls it: every request carries the name as X-User-Id, percent-encoded. */
export function createApi(baseUrl: string, name: string): Api {
  async function call<T>(
    method: string,
    path: string,
    schema: Schema<T> | null,
    options: { body?: unknown; idempotencyKey?: string } = {},
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { [HEADERS.userId]: encodeUserId(name) };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    if (options.idempotencyKey !== undefined)
      headers[HEADERS.idempotencyKey] = options.idempotencyKey;
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: options.body === undefined ? null : JSON.stringify(options.body),
        cache: 'no-store',
      });
    } catch {
      return { ok: false, kind: 'network' };
    }
    const json: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    if (response.ok) {
      if (schema === null) return { ok: true, data: null as T };
      const parsed = schema.safeParse(json);
      return parsed.success ? { ok: true, data: parsed.data } : unexpected(response.status);
    }
    const parsed = errorBodySchema.safeParse(json);
    if (!parsed.success) return unexpected(response.status);
    const { code, ...rest } = parsed.data.error;
    // The page writes its own message, in the viewer's language, from the code.
    const details = Object.fromEntries(
      Object.entries(rest).filter(([key, value]) => key !== 'message' && value !== undefined),
    ) as ErrorDetails;
    const retryAfter = Number(response.headers.get(HEADERS.retryAfter));
    if (retryAfter > 0) details.retryAfterSeconds = retryAfter;
    return { ok: false, kind: 'error', status: response.status, error: { code, details } };
  }

  return {
    seats: (eventId) => call('GET', `/events/${eventId}/seats`, seatListSchema),
    me: () => call('GET', '/me', meResponseSchema),
    createHold: (eventId, seatIds, key) =>
      call('POST', `/events/${eventId}/holds`, createHoldResponseSchema, {
        body: { seatIds },
        idempotencyKey: key,
      }),
    confirmHold: (holdId, key) =>
      call('POST', `/holds/${holdId}/confirm`, confirmHoldResponseSchema, { idempotencyKey: key }),
    cancelHold: (holdId) => call('DELETE', `/holds/${holdId}`, null),
    joinWaitlist: (eventId, section, count) =>
      call('POST', `/events/${eventId}/waitlist`, waitlistEntrySchema, {
        body: { section, count },
      }),
    leaveWaitlist: (entryId) => call('DELETE', `/waitlist/${entryId}`, null),
  };
}

// An answer the contract does not describe: shown as the API's own unexpected-failure message.
function unexpected(status: number): ApiResult<never> {
  return { ok: false, kind: 'error', status, error: { code: 'INTERNAL_ERROR', details: {} } };
}

/** A request whose outcome is unknown may be retried with the same Idempotency-Key. */
export function outcomeUnknown(result: ApiResult<unknown>): boolean {
  if (result.ok) return false;
  return result.kind === 'network' || result.status >= 500 || result.error.code === 'RATE_LIMITED';
}
