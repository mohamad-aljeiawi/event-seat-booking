import {
  HEADERS,
  meResponseSchema,
  seatListSchema,
  type LiveSeatChange,
  type MeResponse,
  type Seat,
  type SeatStatus,
} from '@app/contracts';
import { publishChanges } from '@app/changes';
import { applySeatChanges, connectLive, type LiveStatus } from '@app/live-client';
import type { Redis } from 'ioredis';

import { api } from './api.ts';
import { env } from './env.ts';

/** Something the viewer received, with the moment it arrived (`performance.now()`). */
export type Received =
  | { at: number; kind: 'sync' }
  | { at: number; kind: 'seat'; seatId: string; status: SeatStatus }
  | { at: number; kind: 'me' }
  | { at: number; kind: 'queue'; section: string }
  | { at: number; kind: 'status'; status: LiveStatus }
  | { at: number; kind: 'read'; me: MeResponse }
  /** A full read of the map has landed, with the changes pushed during it applied on top. */
  | { at: number; kind: 'map' };

/**
 * A page as the browser runs it, without the browser: `connectLive` (the page's own client), a
 * full read of the map and `GET /me` on every `sync`, the pushed changes applied on top, and
 * `GET /me` again on `me`, or on `queue` for a section the viewer waits in. Everything it receives is logged with its time of arrival.
 */
export interface Viewer {
  userId: string;
  /** The API instance of the current stream. */
  instance: string | null;
  /** The seat map as the page shows it now. */
  seats: Seat[] | undefined;
  me: MeResponse | undefined;
  log: Received[];
  status(seatId: string): SeatStatus | undefined;
  /** Waits for a received entry after `since` that `match` accepts; returns it. */
  received<K extends Received['kind']>(
    kind: K,
    match: (entry: Extract<Received, { kind: K }>) => boolean,
    since: number,
    timeoutMs?: number,
  ): Promise<Extract<Received, { kind: K }>>;
  /** Cuts the connection as a network would, and holds every reconnect until `reconnect()`. */
  cut(): void;
  reconnect(): void;
  close(): void;
}

function openOne(eventId: string, userId: string): Viewer {
  const sockets: AbortController[] = [];
  let gate: { promise: Promise<void>; open: () => void } | undefined;
  let late: LiveSeatChange[] | undefined;
  let reads = Promise.resolve();
  const now = () => performance.now();

  const viewer: Viewer = {
    userId,
    instance: null,
    seats: undefined,
    me: undefined,
    log: [],
    status: (seatId) => viewer.seats?.find((s) => s.seatId === seatId)?.status,
    async received(kind, match, since, timeoutMs = 5000) {
      const deadline = now() + timeoutMs;
      for (;;) {
        const found = viewer.log.find(
          (e): e is Extract<Received, { kind: typeof kind }> =>
            e.kind === kind && e.at >= since && match(e as never),
        );
        if (found !== undefined) return found;
        if (now() > deadline)
          throw new Error(`${userId} received no ${kind} in ${timeoutMs} ms: ${describe(viewer)}`);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
    cut() {
      let open = () => {};
      const promise = new Promise<void>((resolve) => (open = resolve));
      gate = { promise, open };
      for (const socket of sockets.splice(0)) socket.abort();
    },
    reconnect() {
      gate?.open();
      gate = undefined;
    },
    close() {
      viewer.reconnect();
      close();
    },
  };

  const readMe = async () => {
    const response = await api('GET', '/me', { userId });
    const me = meResponseSchema.parse(response.body);
    viewer.me = me;
    viewer.log.push({ at: now(), kind: 'read', me });
  };
  const readAll = async () => {
    late = [];
    const [seats] = await Promise.all([
      api('GET', `/events/${eventId}/seats`, { userId }),
      readMe(),
    ]);
    viewer.seats = applySeatChanges(seatListSchema.parse(seats.body), late);
    late = undefined;
    viewer.log.push({ at: now(), kind: 'map' });
  };

  // The network the page's client sees: a test can cut it, and keep it down.
  const network: typeof fetch = async (input, init) => {
    await gate?.promise;
    const socket = new AbortController();
    init?.signal?.addEventListener('abort', () => socket.abort());
    sockets.push(socket);
    const response = await fetch(input, { ...init, signal: socket.signal });
    viewer.instance = response.headers.get(HEADERS.instance);
    return response;
  };

  const close = connectLive(
    { apiUrl: env.apiUrl, eventId, name: userId },
    {
      onSync: () => {
        viewer.log.push({ at: now(), kind: 'sync' });
        reads = reads.then(readAll, readAll);
      },
      onSeats: (changes) => {
        const at = now();
        for (const c of changes) viewer.log.push({ at, kind: 'seat', ...c });
        late?.push(...changes);
        if (viewer.seats !== undefined) viewer.seats = applySeatChanges(viewer.seats, changes);
      },
      onMe: () => {
        viewer.log.push({ at: now(), kind: 'me' });
        reads = reads.then(readMe, readMe);
      },
      onQueue: (section) => {
        viewer.log.push({ at: now(), kind: 'queue', section });
        const waiting = viewer.me?.waitlist.some(
          (e) => e.status === 'waiting' && e.section === section,
        );
        if (waiting === true) reads = reads.then(readMe, readMe);
      },
      onStatus: (status) => viewer.log.push({ at: now(), kind: 'status', status }),
    },
    { fetch: network },
  );
  return viewer;
}

/**
 * Opens a viewer and waits for its first full read. With `instance`, opens viewers through nginx
 * until one lands on that API instance (round robin), closing the others.
 */
export async function openViewer(
  eventId: string,
  userId: string,
  instance?: string,
): Promise<Viewer> {
  for (let attempt = 0; attempt < 20; attempt++) {
    const viewer = openOne(eventId, userId);
    await viewer.received('map', () => true, 0, 10_000);
    if (instance === undefined || viewer.instance === instance) return viewer;
    viewer.close();
  }
  throw new Error(`no stream landed on ${instance}`);
}

/**
 * Announces seeded rows to the live streams as the API or a worker would after its commit: for
 * states a test writes straight into the database.
 */
export function announce(
  redis: Redis,
  changes: { eventId: string; seatIds?: string[]; userIds?: string[]; sections?: string[] },
): Promise<void> {
  return publishChanges(redis, changes);
}

function describe(viewer: Viewer): string {
  return JSON.stringify(viewer.log.slice(-10).map(({ at: _at, ...rest }) => rest));
}
