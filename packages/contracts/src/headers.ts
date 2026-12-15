import { z } from 'zod';

/** Header names, lower case as Node delivers them. */
export const HEADERS = {
  userId: 'x-user-id',
  idempotencyKey: 'idempotency-key',
  retryAfter: 'retry-after',
  /** Which API instance answered. */
  instance: 'x-instance-id',
} as const;

export const USER_ID_MAX_LENGTH = 50;

/** An Idempotency-Key header: 1 to 255 printable ASCII characters (R9). */
export const idempotencyKeySchema = z.string().regex(/^[\x20-\x7e]{1,255}$/);

/**
 * A user id once decoded: 1 to 50 characters, counted as Unicode code points, with no control
 * character (PostgreSQL cannot store NUL, and none belongs in a name).
 */
export const userIdSchema = z.string().refine((value) => {
  const characters = [...value];
  return (
    characters.length > 0 &&
    characters.length <= USER_ID_MAX_LENGTH &&
    characters.every((c) => {
      const code = c.codePointAt(0) ?? 0;
      return code >= 0x20 && code !== 0x7f && !(code >= 0x80 && code <= 0x9f);
    })
  );
});

/**
 * The X-User-Id header for a name: UTF-8, percent-encoded as RFC 3986 asks (what
 * `encodeURIComponent` does), so any script travels in an ASCII header. `alice` stays `alice`.
 */
export function encodeUserId(name: string): string {
  return encodeURIComponent(name);
}

export type DecodedUserId = { ok: true; userId: string } | { ok: false; reason: string };

// A header value carries only printable ASCII; anything else must arrive percent-encoded.
const PRINTABLE_ASCII = /^[\x20-\x7e]*$/;

/** Reads an X-User-Id header: decodes it, then applies the 1 to 50 character rule to the result. */
export function decodeUserId(header: string): DecodedUserId {
  if (!PRINTABLE_ASCII.test(header))
    return { ok: false, reason: 'X-User-Id must be percent-encoded UTF-8 (RFC 3986)' };
  let userId: string;
  try {
    userId = decodeURIComponent(header);
  } catch {
    return { ok: false, reason: 'X-User-Id is not valid percent-encoding (RFC 3986, UTF-8)' };
  }
  if (!userIdSchema.safeParse(userId).success)
    return {
      ok: false,
      reason: `X-User-Id must be 1 to ${USER_ID_MAX_LENGTH} characters once decoded, with no control characters`,
    };
  return { ok: true, userId };
}
