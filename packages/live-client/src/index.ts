import {
  encodeUserId,
  HEADERS,
  LIVE_HEARTBEAT_MS,
  LiveDecoder,
  type LiveSeatChange,
  type Seat,
} from '@app/contracts';

/** `connecting` until the first `sync`; `reconnecting` from any drop or failure until the next. */
export type LiveStatus = 'connecting' | 'live' | 'reconnecting';

export interface LiveSource {
  apiUrl: string;
  eventId: string;
  /** The viewer's name: sent as X-User-Id, percent-encoded, like every other request. */
  name: string;
}

export interface LiveHandlers {
  /** Connected or reconnected, or the server may have missed changes: re-read everything once. */
  onSync(): void;
  /** Seats changed; each status is this viewer's own. */
  onSeats(changes: LiveSeatChange[]): void;
  /** The viewer's own hold, offer or waitlist entry changed: re-read `GET /me`. */
  onMe(): void;
  /** A section's queue moved: a viewer waiting there re-reads `GET /me` for the position. */
  onQueue(section: string): void;
  onStatus(status: LiveStatus): void;
}

export interface LiveOptions {
  /** The fetch to connect with. Tests pass one that can cut the connection; the page never does. */
  fetch?: typeof fetch;
}

/** A connection that has sent nothing for this long (three heartbeats) is dead: reconnect. */
export const LIVE_SILENCE_MS = LIVE_HEARTBEAT_MS * 3;
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;

/**
 * Opens the viewer's live stream and keeps it open: after a drop, a refused request or a silent
 * connection, it waits (doubling, with jitter, from FIRST_RETRY_MS to MAX_RETRY_MS) and connects
 * again. The server sends `sync` first on every connection, so `onSync` runs once per
 * (re)connection and nothing that changed while disconnected is missed.
 *
 * A `fetch` stream rather than EventSource, which cannot send X-User-Id (ASSUMPTIONS 4).
 * Returns the function that closes it for good.
 */
export function connectLive(
  source: LiveSource,
  handlers: LiveHandlers,
  options: LiveOptions = {},
): () => void {
  const connect = options.fetch ?? fetch;
  const url = `${source.apiUrl}/events/${encodeURIComponent(source.eventId)}/live`;
  let stopped = false;
  let current: AbortController | undefined;
  let wake: (() => void) | undefined;

  async function once(): Promise<boolean> {
    const controller = new AbortController();
    current = controller;
    let synced = false;
    let silence: ReturnType<typeof setTimeout> | undefined;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(() => controller.abort(), LIVE_SILENCE_MS);
    };
    try {
      listen();
      const response = await connect(url, {
        headers: { [HEADERS.userId]: encodeUserId(source.name), accept: 'text/event-stream' },
        signal: controller.signal,
      });
      if (!response.ok || response.body === null) return false;
      const reader = response.body.getReader();
      const text = new TextDecoder();
      const decoder = new LiveDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done || stopped) break;
        listen();
        for (const message of decoder.push(text.decode(value, { stream: true }))) {
          if (stopped) break;
          switch (message.event) {
            case 'sync':
              if (!synced) handlers.onStatus('live');
              synced = true;
              handlers.onSync();
              break;
            case 'seats':
              handlers.onSeats(message.seats);
              break;
            case 'me':
              handlers.onMe();
              break;
            case 'queue':
              handlers.onQueue(message.section);
              break;
          }
        }
      }
    } catch {
      // A drop, a refusal, no network or silence: each ends the same way, with a reconnect.
    } finally {
      clearTimeout(silence);
      controller.abort();
    }
    return synced;
  }

  void (async () => {
    let failures = 0;
    while (!stopped) {
      failures = (await once()) ? 0 : failures + 1;
      if (stopped) return;
      handlers.onStatus('reconnecting');
      const delay = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** failures);
      // Jitter: after an instance restarts, its viewers do not all come back in the same instant.
      await new Promise<void>((resolve) => {
        wake = resolve;
        setTimeout(resolve, delay * (0.5 + Math.random() / 2));
      });
    }
  })();

  return () => {
    stopped = true;
    current?.abort();
    wake?.();
  };
}

/** The seat map with these changes applied; seats not named keep their status. */
export function applySeatChanges(
  seats: readonly Seat[],
  changes: readonly LiveSeatChange[],
): Seat[] {
  if (changes.length === 0) return [...seats];
  const status = new Map(changes.map((c) => [c.seatId, c.status]));
  return seats.map((seat) => {
    const next = status.get(seat.seatId);
    return next === undefined || next === seat.status ? seat : { ...seat, status: next };
  });
}
