import { Body, Controller, Delete, HttpCode, Inject, Logger, Param, Post } from '@nestjs/common';
import { joinWaitlistRequestSchema, type WaitlistEntry } from '@app/contracts';
import type { Db } from '@app/database';
import { joinWaitlist, leaveWaitlist, type WaitlistDeps } from '@app/waitlist';
import type { Redis } from 'ioredis';

import { parse } from '../http/parse.ts';
import { UserId } from '../http/user-id.ts';
import { DB, REDIS } from '../tokens.ts';

@Controller()
export class WaitlistController {
  private readonly logger = new Logger('Waitlist');
  private readonly deps: WaitlistDeps;

  constructor(@Inject(DB) db: Db, @Inject(REDIS) redis: Redis) {
    this.deps = {
      db,
      redis,
      onPublishError: (error) => this.logger.warn(`a change was not announced live: ${error}`),
    };
  }

  @Post('events/:eventId/waitlist')
  join(
    @Param('eventId') eventId: string,
    @UserId() userId: string,
    @Body() body: unknown,
  ): Promise<WaitlistEntry> {
    const request = parse(joinWaitlistRequestSchema, body, 'body');
    return joinWaitlist(this.deps, { eventId, userId }, request);
  }

  @Delete('waitlist/:entryId')
  @HttpCode(204)
  async leave(@Param('entryId') entryId: string, @UserId() userId: string): Promise<void> {
    await leaveWaitlist(this.deps, { entryId, userId });
  }
}
