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

/** Any non-empty string up to 50 characters, counted as Unicode code points. */
export const userIdSchema = z
  .string()
  .refine((value) => value.length > 0 && [...value].length <= USER_ID_MAX_LENGTH);
