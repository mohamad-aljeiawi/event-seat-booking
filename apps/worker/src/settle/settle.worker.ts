import {
  Inject,
  Injectable,
  Logger,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import type { Db } from '@app/database';
import { runSettleJob, sweepEndedHolds } from '@app/release';
import {
  createSettlementQueue,
  PAUSE_CHECK_MS,
  resumeUnleasedPause,
  SETTLE_JOB,
  settleJobSchema,
  SETTLEMENT_QUEUE,
  SWEEP_EVERY_MS,
  SWEEP_JOB,
  SWEEP_SCHEDULER_ID,
  type SettlementQueue,
} from '@app/settlement';
import { Worker, type Job } from 'bullmq';
import type { Redis } from 'ioredis';

import type { Config } from '../setup.ts';
import { CONFIG, DB, REDIS } from '../tokens.ts';

/** Jobs one process runs at once. Each locks one hold's sections, so others can run beside it. */
const CONCURRENCY = 4;

/**
 * Runs the `settle-holds` queue: `settle-hold` jobs (an expiry, a cancel, a recovery) and the
 * sweep, every SWEEP_EVERY_MS and once at start. Every process runs one; any job may land on
 * either, and run again after a crash: the work itself is one idempotent transaction.
 */
@Injectable()
export class SettleWorker implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Settle');
  private readonly queue: SettlementQueue;
  private worker: Worker | undefined;
  private workerConnection: Redis | undefined;
  private pauseCheck: NodeJS.Timeout | undefined;

  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis,
  ) {
    this.queue = createSettlementQueue(redis);
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.queue.upsertJobScheduler(
      SWEEP_SCHEDULER_ID,
      { every: SWEEP_EVERY_MS },
      { name: SWEEP_JOB, opts: { removeOnComplete: true, removeOnFail: true } },
    );
    // BullMQ blocks on the worker's connection while it waits for jobs: give it its own.
    this.workerConnection = this.redis.duplicate();
    this.worker = new Worker(SETTLEMENT_QUEUE, (job) => this.process(job), {
      connection: this.workerConnection,
      concurrency: CONCURRENCY,
    });
    this.worker.on('failed', (job, error) =>
      this.logger.warn(`${job?.id ?? 'a job'} failed: ${error.message}`),
    );
    // Whatever ended while no worker ran: the scheduler's first sweep is only due later.
    await this.sweep().catch((error: unknown) =>
      this.logger.error(`startup sweep failed: ${String(error)}`),
    );
    this.pauseCheck = setInterval(() => void this.endUnleasedPause(), PAUSE_CHECK_MS);
    this.logger.log(`${this.config.workerId} processing ${SETTLEMENT_QUEUE}`);
  }

  async beforeApplicationShutdown(): Promise<void> {
    clearInterval(this.pauseCheck);
    await this.worker?.close();
    await this.queue.close();
    this.workerConnection?.disconnect();
  }

  private async process(job: Job): Promise<void> {
    if (job.name === SWEEP_JOB) {
      await this.sweep();
      return;
    }
    if (job.name !== SETTLE_JOB) throw new Error(`unknown job ${job.name}`);
    const { holdId } = settleJobSchema.parse(job.data);
    const settlement = await runSettleJob(
      {
        db: this.db,
        queue: this.queue,
        redis: this.redis,
        onPublishError: (error) =>
          this.logger.warn(`${job.id}: the change was not announced live: ${String(error)}`),
      },
      holdId,
    );
    // The queue's clock ran ahead of the database's: fail, and the retry's backoff waits.
    if (settlement.status === 'not-due') throw new Error(`hold ${holdId} is not due yet`);
    if (settlement.released.length === 0) return;
    const offers = settlement.offers.map((o) => `${o.seatIds.join(',')} to entry ${o.entryId}`);
    this.logger.log(
      `${job.id}: released ${settlement.released.join(',')}` +
        (offers.length === 0 ? ', none offered' : `; offered ${offers.join('; ')}`),
    );
  }

  /** A pause outlives its lease only if the pauser died: resume it. */
  private async endUnleasedPause(): Promise<void> {
    try {
      if (await resumeUnleasedPause(this.queue, this.redis))
        this.logger.warn('the queue was paused with no lease: resumed');
    } catch (error) {
      this.logger.error(`pause check failed: ${String(error)}`);
    }
  }

  private async sweep(): Promise<void> {
    const found = await sweepEndedHolds(this.db, this.queue);
    if (found.length > 0) this.logger.log(`sweep: ${found.length} ended hold(s) to settle`);
  }
}
