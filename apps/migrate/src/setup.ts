import { createDatabase } from '@app/core-db';
import type { Database, Db } from '@app/database';
import { z } from 'zod';

const env = z.object({ DATABASE_URL: z.string().min(1) }).parse(process.env);

export function createDb(): Db {
  return createDatabase<Database>({
    connectionString: env.DATABASE_URL,
    maxConnections: 1,
    applicationName: 'migrate',
  });
}
