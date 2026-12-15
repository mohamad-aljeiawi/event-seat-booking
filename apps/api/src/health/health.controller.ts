import { Controller, Get, Inject, Res } from '@nestjs/common';
import type { HealthResponse } from '@app/contracts';
import { pingDatabase } from '@app/core-db';
import type { Db } from '@app/database';
import type { Response } from 'express';
import type { Redis } from 'ioredis';

import type { Config } from '../setup.ts';
import { CONFIG, DB, REDIS } from '../tokens.ts';

const PING_TIMEOUT_MS = 1000;

@Controller('health')
export class HealthController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  /** 200 when the database and Redis both answer, 503 otherwise; the body says which. */
  @Get()
  async health(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    const [database, redis] = await Promise.all([
      withTimeout(pingDatabase(this.db)),
      withTimeout(this.redis.ping().then((reply) => reply === 'PONG')),
    ]);
    const ok = database && redis;
    response.status(ok ? 200 : 503);
    return {
      status: ok ? 'ok' : 'degraded',
      instance: this.config.instanceId,
      database: database ? 'up' : 'down',
      redis: redis ? 'up' : 'down',
    };
  }
}

function withTimeout(check: Promise<boolean>): Promise<boolean> {
  const timeout = new Promise<boolean>((resolve) => setTimeout(resolve, PING_TIMEOUT_MS, false));
  return Promise.race([check.catch(() => false), timeout]);
}
