import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Db } from '@app/database';
import { LiveHub } from '@app/live';
import type { Redis } from 'ioredis';

import type { Config } from '../setup.ts';
import { CONFIG, DB, REDIS } from '../tokens.ts';

/** This instance's live streams, hearing every change on Redis from start to shutdown. */
@Injectable()
export class LiveStreams implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Live');
  readonly hub: LiveHub;
  private subscriber: Redis | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(DB) db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.hub = new LiveHub(db, (what, error) =>
      this.logger.warn(`${what} failed; its viewers re-read: ${String(error)}`),
    );
  }

  async onApplicationBootstrap(): Promise<void> {
    // A subscribed connection can do nothing else: it gets its own.
    this.subscriber = this.redis.duplicate({ connectionName: `${this.config.instanceId}-live` });
    await this.hub.listen(this.subscriber);
  }

  // Before the HTTP server closes, which waits for every open connection: the clients move to the
  // other instance at once.
  beforeApplicationShutdown(): void {
    this.hub.close();
    this.subscriber?.disconnect();
  }
}
