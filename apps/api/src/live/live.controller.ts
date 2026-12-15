import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import { AppError } from '@app/contracts';
import type { Db } from '@app/database';
import { findEvent } from '@app/events';
import type { Response } from 'express';

import { UserId } from '../http/user-id.ts';
import { DB } from '../tokens.ts';
import { LiveStreams } from './live.streams.ts';

/** A client that has this much unsent is not keeping up: its stream ends, and it re-reads. */
const MAX_UNSENT_BYTES = 1024 * 1024;

@Controller()
export class LiveController {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly streams: LiveStreams,
  ) {}

  /** `GET /events/:eventId/live`: the viewer's live stream (docs/decisions/live-updates.md). */
  @Get('events/:eventId/live')
  async stream(
    @Param('eventId') eventId: string,
    @UserId() userId: string,
    @Res() response: Response,
  ): Promise<void> {
    let leave = () => {};
    let closed = false;
    // The response's close, not the request's: a request with no body closes once it is read.
    response.on('close', () => {
      closed = true;
      leave();
    });

    const event = await findEvent(this.db, eventId);
    if (event === undefined) throw new AppError('EVENT_NOT_FOUND');
    if (closed) return;

    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    // For nginx, whatever its configuration: pass this response on as it is written.
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    leave = this.streams.hub.join(event.id, {
      userId,
      write: (frame) => {
        response.write(frame);
        return response.writableLength <= MAX_UNSENT_BYTES;
      },
      end: () => response.end(),
    });
  }
}
