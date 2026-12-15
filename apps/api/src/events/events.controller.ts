import { Controller, Get, Inject, Param } from '@nestjs/common';
import { AppError, type Event, type Seat } from '@app/contracts';
import type { Db } from '@app/database';
import { findEvent, listEvents, seatMap } from '@app/events';

import { UserId } from '../http/user-id.ts';
import { DB } from '../tokens.ts';

@Controller('events')
export class EventsController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get()
  list(): Promise<Event[]> {
    return listEvents(this.db);
  }

  @Get(':eventId')
  async one(@Param('eventId') eventId: string): Promise<Event> {
    const event = await findEvent(this.db, eventId);
    if (event === undefined) throw new AppError('EVENT_NOT_FOUND');
    return event;
  }

  @Get(':eventId/seats')
  async seats(@Param('eventId') eventId: string, @UserId() userId: string): Promise<Seat[]> {
    const seats = await seatMap(this.db, eventId, userId);
    if (seats === undefined) throw new AppError('EVENT_NOT_FOUND');
    return seats;
  }
}
