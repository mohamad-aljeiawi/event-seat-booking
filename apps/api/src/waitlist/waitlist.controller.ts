import { Body, Controller, Delete, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { joinWaitlistRequestSchema, type WaitlistEntry } from '@app/contracts';
import type { Db } from '@app/database';
import { joinWaitlist, leaveWaitlist } from '@app/waitlist';

import { parse } from '../http/parse.ts';
import { UserId } from '../http/user-id.ts';
import { DB } from '../tokens.ts';

@Controller()
export class WaitlistController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post('events/:eventId/waitlist')
  join(
    @Param('eventId') eventId: string,
    @UserId() userId: string,
    @Body() body: unknown,
  ): Promise<WaitlistEntry> {
    const request = parse(joinWaitlistRequestSchema, body, 'body');
    return joinWaitlist(this.db, { eventId, userId }, request);
  }

  @Delete('waitlist/:entryId')
  @HttpCode(204)
  async leave(@Param('entryId') entryId: string, @UserId() userId: string): Promise<void> {
    await leaveWaitlist(this.db, { entryId, userId });
  }
}
