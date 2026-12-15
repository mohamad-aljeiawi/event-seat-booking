import { Controller, Get, Inject } from '@nestjs/common';
import type { MeResponse } from '@app/contracts';
import type { Db } from '@app/database';
import { me } from '@app/me';

import { UserId } from '../http/user-id.ts';
import { DB } from '../tokens.ts';

@Controller('me')
export class MeController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  get(@UserId() userId: string): Promise<MeResponse> {
    return me(this.db, userId);
  }
}
