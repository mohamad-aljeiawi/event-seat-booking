import { Module } from '@nestjs/common';

import { SettleWorker } from './settle.worker.ts';

/** Settles ended holds: expiry, release, waitlist offers, and the recovery sweep. */
@Module({ providers: [SettleWorker] })
export class SettleModule {}
