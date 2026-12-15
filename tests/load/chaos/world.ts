import type { Client } from './client.ts';
import { wallNow } from './client.ts';

export type Mode = 'quick' | 'long';

export interface Anomaly {
  check: string;
  person: string;
  text: string;
}

/** What every person shares: the API, the clock of the run, and what others leak by being seen. */
export class World {
  readonly client: Client;
  readonly eventId: string;
  readonly mode: Mode;
  readonly runTag: string;
  readonly startAt: number;
  readonly crowdEndAt: number;
  /** Ids a snooper can guess: holds and entries other people were given, with their owner. */
  readonly seenHolds: { holdId: string; owner: string }[] = [];
  readonly seenEntries: { entryId: string; owner: string }[] = [];
  /** Keys other people sent, with the request they sent them on. */
  readonly seenKeys: { owner: string; key: string; path: string; body: string | undefined }[] = [];
  readonly anomalies: Anomaly[] = [];
  /** How the API answered where the docs allow two readings: topic → answer → count. */
  readonly readings = new Map<string, Map<string, number>>();
  private readonly skewSamples: number[] = [];

  constructor(options: {
    client: Client;
    eventId: string;
    mode: Mode;
    runTag: string;
    startAt: number;
    crowdSeconds: number;
  }) {
    this.client = options.client;
    this.eventId = options.eventId;
    this.mode = options.mode;
    this.runTag = options.runTag;
    this.startAt = options.startAt;
    this.crowdEndAt = options.startAt + options.crowdSeconds * 1000;
  }

  active(): boolean {
    return wallNow() < this.crowdEndAt;
  }

  note(topic: string, answer: string): void {
    const answers = this.readings.get(topic) ?? new Map<string, number>();
    answers.set(answer, (answers.get(answer) ?? 0) + 1);
    this.readings.set(topic, answers);
  }

  anomaly(check: string, person: string, text: string): void {
    this.anomalies.push({ check, person, text });
  }

  /** A hold's expiresAt is its creation plus exactly 10 minutes (R4): one sample of the offset. */
  sampleSkew(expiresAt: string, sentAt: number, receivedAt: number): void {
    if (this.skewSamples.length >= 101) return;
    this.skewSamples.push(Date.parse(expiresAt) - 600_000 - (sentAt + receivedAt) / 2);
  }

  /** The database clock minus this machine's clock, in ms: the median of the samples. */
  skew(): number {
    if (this.skewSamples.length === 0) return 0;
    const sorted = [...this.skewSamples].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)] as number;
  }

  /** This machine's time at which the database clock reads `serverTime`. */
  localTimeOf(serverTime: string): number {
    return Date.parse(serverTime) - this.skew();
  }
}
