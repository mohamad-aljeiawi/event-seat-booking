import {
  Global,
  Inject,
  Module,
  type DynamicModule,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Db } from '@app/database';
import type { SettlementQueue } from '@app/settlement';
import type { Redis } from 'ioredis';

import type { Clients, Config } from './setup.ts';
import { CONFIG, DB, REDIS, SETTLEMENT_QUEUE } from './tokens.ts';

/** Gives every module the config, the database, Redis and the settlement queue, and closes them. */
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
        { provide: SETTLEMENT_QUEUE, useValue: clients.settlementQueue },
      ],
      exports: [CONFIG, DB, REDIS, SETTLEMENT_QUEUE],
    };
  }

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SETTLEMENT_QUEUE) private readonly settlementQueue: SettlementQueue,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.settlementQueue.close().catch(() => undefined);
    await Promise.allSettled([this.db.destroy(), this.redis.quit()]);
  }
}
