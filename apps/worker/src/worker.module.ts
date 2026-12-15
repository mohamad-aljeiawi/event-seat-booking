import { Module, type DynamicModule } from '@nestjs/common';

import { CoreModule } from './core.module.ts';
import { Readiness } from './readiness.ts';
import { SettleModule } from './settle/settle.module.ts';
import type { Clients, Config } from './setup.ts';

@Module({})
export class WorkerModule {
  static forRoot(config: Config, clients: Clients): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        CoreModule.forRoot(config, clients),
        // Job modules, one per line.
        SettleModule,
      ],
      providers: [Readiness],
    };
  }
}
