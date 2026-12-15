import { AppError } from '@app/contracts';
import type { z } from 'zod';

/** Parses a body, a parameter or a header with its contract schema; INVALID_REQUEST if it fails. */
export function parse<S extends z.ZodType>(schema: S, value: unknown, what: string): z.output<S> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues
    .map((issue) =>
      issue.path.length === 0 ? issue.message : `${issue.path.join('.')}: ${issue.message}`,
    )
    .join('; ');
  throw new AppError('INVALID_REQUEST', {}, `${what}: ${issues}`);
}
