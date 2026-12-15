import { hostname } from 'node:os';

import { createDatabase } from '@app/core-db';
import type { Database, Db } from '@app/database';
import { createSettlementQueue, type SettlementQueue } from '@app/settlement';
import { Redis } from 'ioredis';
import { z } from 'zod';

export interface Config {
  port: number;
  instanceId: string;
  corsOrigin: string;
}

export interface Clients {
  db: Db;
  redis: Redis;
  /** Where the API hands ended and new holds to the workers. */
  settlementQueue: SettlementQueue;
}

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(20),
    REDIS_URL: z.string().min(1),
    INSTANCE_ID: z.string().min(1).default(hostname()),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),
  })
  .parse(process.env);

export const config: Config = {
  port: env.PORT,
  instanceId: env.INSTANCE_ID,
  corsOrigin: env.CORS_ORIGIN,
};

export function createClients(): Clients {
  const redis = new Redis(env.REDIS_URL, { connectionName: env.INSTANCE_ID });
  return {
    db: createDatabase<Database>({
      connectionString: env.DATABASE_URL,
      maxConnections: env.DATABASE_POOL_SIZE,
      applicationName: env.INSTANCE_ID,
    }),
    redis,
    settlementQueue: createSettlementQueue(redis),
  };
}
