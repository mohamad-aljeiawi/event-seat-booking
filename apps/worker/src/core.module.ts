import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Db } from '@app/database';
import type { Redis } from 'ioredis';

import type { Clients, Config } from './setup.ts';
import { CONFIG, DB, REDIS } from './tokens.ts';

/** Gives every module the config, the database and Redis, and closes them on shutdown. */
@Global()
@Module({})
export class CoreModule implements OnApplicationShutdown {
  static forRoot(config: Config, clients: Clients): DynamicModule {
    return {
      module: CoreModule,
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: DB, useValue: clients.db },
        { provide: REDIS, useValue: clients.redis },
      ],
      exports: [CONFIG, DB, REDIS],
    };
  }

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.db.destroy(), this.redis.quit()]);
  }
}
