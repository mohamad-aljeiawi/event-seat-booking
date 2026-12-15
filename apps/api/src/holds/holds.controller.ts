import {
  Body,
  Controller,
  Delete,
  Headers,
  HttpCode,
  Inject,
  Logger,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { HEADERS, idempotencyKeySchema } from '@app/contracts';
import type { Db } from '@app/database';
import { cancelHold, confirmHold, createHold, type HoldsDeps, type Reply } from '@app/holds';
import type { SettlementQueue } from '@app/settlement';
import type { Response } from 'express';
import type { Redis } from 'ioredis';

import { renderError } from '../http/error.filter.ts';
import { parse } from '../http/parse.ts';
import { UserId } from '../http/user-id.ts';
import { DB, REDIS, SETTLEMENT_QUEUE } from '../tokens.ts';

@Controller()
export class HoldsController {
  private readonly logger = new Logger('Holds');
  private readonly deps: HoldsDeps;

  constructor(
    @Inject(DB) db: Db,
    @Inject(REDIS) redis: Redis,
    @Inject(SETTLEMENT_QUEUE) queue: SettlementQueue,
  ) {
    this.deps = {
      db,
      redis,
      queue,
      renderError,
      onHandOffError: (holdId, error) =>
        this.logger.warn(`hold ${holdId} not handed to the workers; the sweep will: ${error}`),
      onPublishError: (error) => this.logger.warn(`a change was not announced live: ${error}`),
    };
  }

  // The body is passed on unparsed: an invalid one is still a hold request, and counts (R8).
  @Post('events/:eventId/holds')
  async create(
    @Param('eventId') eventId: string,
    @UserId() userId: string,
    @Headers(HEADERS.idempotencyKey) key: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const idempotencyKey = parseKey(key);
    return send(
      response,
      await createHold(this.deps, {
        eventId,
        userId,
        body,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }),
    );
  }

  @Post('holds/:holdId/confirm')
  async confirm(
    @Param('holdId') holdId: string,
    @UserId() userId: string,
    @Headers(HEADERS.idempotencyKey) key: string | undefined,
    @Res({ passthrough: true }) response: Response,
  ): Promise<unknown> {
    const idempotencyKey = parseKey(key);
    return send(
      response,
      await confirmHold(this.deps, {
        holdId,
        userId,
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      }),
    );
  }

  @Delete('holds/:holdId')
  @HttpCode(204)
  async cancel(@Param('holdId') holdId: string, @UserId() userId: string): Promise<void> {
    await cancelHold(this.deps, { holdId, userId });
  }
}

function parseKey(key: string | undefined): string | undefined {
  return key === undefined ? undefined : parse(idempotencyKeySchema, key, 'Idempotency-Key');
}

function send(response: Response, reply: Reply): unknown {
  response.status(reply.status);
  return reply.body;
}
