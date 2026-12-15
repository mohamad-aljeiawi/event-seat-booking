import { Module } from '@nestjs/common';

import { WaitlistController } from './waitlist.controller.ts';

@Module({ controllers: [WaitlistController] })
export class WaitlistModule {}
