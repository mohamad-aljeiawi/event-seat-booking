import { Module, type DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';

import { CoreModule } from './core.module.ts';
import { EventsModule } from './events/events.module.ts';
import { HealthModule } from './health/health.module.ts';
import { MeModule } from './me/me.module.ts';
import { HoldsModule } from './holds/holds.module.ts';
import { ErrorFilter } from './http/error.filter.ts';
import { UserIdGuard } from './http/user-id.ts';
import { LiveModule } from './live/live.module.ts';
import type { Clients, Config } from './setup.ts';
import { WaitlistModule } from './waitlist/waitlist.module.ts';

@Module({})
export class AppModule {
  static forRoot(config: Config, clients: Clients): DynamicModule {
    return {
      module: AppModule,
      imports: [
        CoreModule.forRoot(config, clients),
        // Feature modules, one per line.
        EventsModule,
        HealthModule,
        WaitlistModule,
        MeModule,
        HoldsModule,
        LiveModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: UserIdGuard },
        { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    };
  }
}
