import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { pingDatabase } from '@app/core-db';
import type { Db } from '@app/database';
import type { Redis } from 'ioredis';

import type { Config } from './setup.ts';
import { CONFIG, DB, REDIS } from './tokens.ts';

const ATTEMPTS = 30;
const DELAY_MS = 1000;

/** Waits for PostgreSQL and Redis at start; exits with an error if they never answer. */
@Injectable()
export class Readiness implements OnApplicationBootstrap {
  private readonly logger = new Logger('Worker');

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const [database, redis] = await Promise.all([
        pingDatabase(this.db),
        this.redis.ping().then(
          (reply) => reply === 'PONG',
          () => false,
        ),
      ]);
      if (database && redis) {
        this.logger.log(`${this.config.workerId} ready: database up, redis up`);
        return;
      }
      this.logger.warn(
        `${this.config.workerId} waiting: database ${database ? 'up' : 'down'}, redis ${redis ? 'up' : 'down'}`,
      );
      await new Promise((resolve) => setTimeout(resolve, DELAY_MS));
    }
    throw new Error(`${this.config.workerId}: database or redis not reachable`);
  }
}
