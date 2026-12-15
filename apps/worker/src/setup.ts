import { hostname } from 'node:os';

import { createDatabase } from '@app/core-db';
import type { Database, Db } from '@app/database';
import { Redis } from 'ioredis';
import { z } from 'zod';

export interface Config {
  workerId: string;
}

export interface Clients {
  db: Db;
  redis: Redis;
}

const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(10),
    REDIS_URL: z.string().min(1),
    WORKER_ID: z.string().min(1).default(hostname()),
  })
  .parse(process.env);

export const config: Config = { workerId: env.WORKER_ID };

export function createClients(): Clients {
  return {
    db: createDatabase<Database>({
      connectionString: env.DATABASE_URL,
      maxConnections: env.DATABASE_POOL_SIZE,
      applicationName: env.WORKER_ID,
    }),
    // BullMQ requires maxRetriesPerRequest: null on the connections it blocks on.
    redis: new Redis(env.REDIS_URL, { connectionName: env.WORKER_ID, maxRetriesPerRequest: null }),
  };
}
