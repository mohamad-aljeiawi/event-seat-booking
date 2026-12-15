import { CHANGES_CHANNEL, parseChanges, type Changes } from '@app/changes';
import {
  encodeLiveMessage,
  LIVE_HEARTBEAT,
  LIVE_HEARTBEAT_MS,
  type LiveMessage,
} from '@app/contracts';
import { toApi, type Db } from '@app/database';
import { readSeats, type SeatRecord } from '@app/seats';
import type { Redis } from 'ioredis';

/** One open stream on this instance: whose it is, and how to write to it. */
export interface Viewer {
  userId: string;
  /** Writes a frame. False when the client does not keep up: the hub then ends the stream. */
  write(frame: string): boolean;
  /** Ends the stream. The client reconnects and re-reads, so nothing it missed stays missed. */
  end(): void;
}

// No user id is empty, so with this viewer every held seat reads `held`, never `mine`.
const NOBODY = '';

/**
 * The live streams of one API instance (docs/decisions/live-updates.md). It hears every change
 * on CHANGES_CHANNEL, from any instance or worker, reads the changed seats again from
 * `seat_states`, and writes each viewer the statuses as that viewer sees them.
 *
 * Seat reads run one at a time and take every seat named since the last read: a read starts after
 * the messages it covers arrived, so after the commits they announce, and the last frame a viewer
 * gets for a seat is never older than the last change announced for it. Under load, many changes
 * cost one read per instance, however many viewers watch.
 */
export class LiveHub {
  private readonly db: Db;
  private readonly onError: (what: string, error: unknown) => void;
  private readonly viewers = new Map<string, Set<Viewer>>();
  private dirty = new Map<string, Set<string>>();
  private reading = false;
  private heartbeat: NodeJS.Timeout | undefined;

  constructor(db: Db, onError: (what: string, error: unknown) => void) {
    this.db = db;
    this.onError = onError;
  }

  /**
   * Starts hearing changes on `subscriber`, a Redis connection of its own (a subscribed
   * connection can do nothing else), and the heartbeat. Pub/sub keeps no messages: when the
   * connection comes back after a loss, every viewer is told to re-read.
   */
  async listen(subscriber: Redis): Promise<void> {
    let lost = false;
    subscriber.on('message', (_channel: string, message: string) => this.receive(message));
    subscriber.on('close', () => {
      lost = true;
    });
    subscriber.on('ready', () => {
      if (!lost) return;
      lost = false;
      for (const eventId of this.viewers.keys()) this.sync(eventId);
    });
    await subscriber.subscribe(CHANGES_CHANNEL);
    this.heartbeat = setInterval(() => this.writeAll(LIVE_HEARTBEAT), LIVE_HEARTBEAT_MS);
  }

  /** Adds a viewer of the event and sends it `sync`. Returns the function that removes it. */
  join(eventId: string, viewer: Viewer): () => void {
    let viewers = this.viewers.get(eventId);
    if (viewers === undefined) {
      viewers = new Set();
      this.viewers.set(eventId, viewers);
    }
    const set = viewers;
    set.add(viewer);
    this.write(viewer, { event: 'sync' });
    return () => {
      set.delete(viewer);
      if (set.size === 0 && this.viewers.get(eventId) === set) this.viewers.delete(eventId);
    };
  }

  /** Ends every stream: on shutdown, so clients move to the other instance at once. */
  close(): void {
    clearInterval(this.heartbeat);
    for (const set of this.viewers.values()) for (const viewer of [...set]) viewer.end();
    this.viewers.clear();
  }

  /** One message from CHANGES_CHANNEL. */
  private receive(message: string): void {
    const changes = parseChanges(message);
    if (changes === undefined) return;
    const viewers = this.viewers.get(changes.eventId);
    if (viewers === undefined) return;
    this.notify(viewers, changes);
    if (changes.seatIds.length === 0) return;
    const dirty = this.dirty.get(changes.eventId) ?? new Set();
    for (const seatId of changes.seatIds) dirty.add(seatId);
    this.dirty.set(changes.eventId, dirty);
    void this.readDirty();
  }

  private notify(viewers: Set<Viewer>, changes: Changes): void {
    const users = new Set(changes.userIds);
    for (const viewer of [...viewers]) {
      if (users.has(viewer.userId)) this.write(viewer, { event: 'me' });
      for (const section of changes.sections) this.write(viewer, { event: 'queue', section });
    }
  }

  private async readDirty(): Promise<void> {
    if (this.reading) return;
    this.reading = true;
    try {
      while (this.dirty.size > 0) {
        const batch = this.dirty;
        this.dirty = new Map();
        for (const [eventId, seatIds] of batch) {
          if (!this.viewers.has(eventId)) continue;
          let records: SeatRecord[];
          try {
            records = await readSeats(this.db, eventId, [...seatIds]);
          } catch (error) {
            // A change this instance cannot read is a change its viewers would miss.
            this.onError(`reading ${seatIds.size} changed seat(s)`, error);
            this.sync(eventId);
            continue;
          }
          this.sendSeats(eventId, records);
        }
      }
    } finally {
      this.reading = false;
    }
  }

  /** One frame for every viewer who has none of these seats; its own for one who has. */
  private sendSeats(eventId: string, records: readonly SeatRecord[]): void {
    const viewers = this.viewers.get(eventId);
    if (viewers === undefined || records.length === 0) return;
    const holders = new Set(records.flatMap((r) => (r.holderId === null ? [] : [r.holderId])));
    const shared = seatsFrame(records, NOBODY);
    for (const viewer of [...viewers]) {
      const frame = holders.has(viewer.userId) ? seatsFrame(records, viewer.userId) : shared;
      this.writeFrame(viewer, frame);
    }
  }

  private sync(eventId: string): void {
    for (const viewer of [...(this.viewers.get(eventId) ?? [])])
      this.write(viewer, { event: 'sync' });
  }

  private writeAll(frame: string): void {
    for (const set of this.viewers.values())
      for (const viewer of [...set]) this.writeFrame(viewer, frame);
  }

  private write(viewer: Viewer, message: LiveMessage): void {
    this.writeFrame(viewer, encodeLiveMessage(message));
  }

  private writeFrame(viewer: Viewer, frame: string): void {
    if (!viewer.write(frame)) viewer.end();
  }
}

function seatsFrame(records: readonly SeatRecord[], viewerId: string): string {
  return encodeLiveMessage({
    event: 'seats',
    seats: records.map((r) => ({
      seatId: r.seatId,
      status: toApi.seatStatus(r.availability, r.holderId, viewerId),
    })),
  });
}
