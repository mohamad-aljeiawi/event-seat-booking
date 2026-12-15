import { z } from 'zod';

const connectionSchema = z.enum(['up', 'down']);

/** `GET /health`: 200 when both connections are up, 503 otherwise, with the same body. */
export const healthResponseSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  /** Which API instance answered. */
  instance: z.string(),
  database: connectionSchema,
  redis: connectionSchema,
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
