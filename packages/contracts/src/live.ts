import { z } from 'zod';

import { seatSchema, sectionSchema } from './events.ts';

/**
 * `GET /events/:eventId/live`: a `text/event-stream` of what changed, as the viewer named in
 * X-User-Id sees it. An addition (ASSUMPTIONS 4, docs/decisions/live-updates.md).
 */
export const liveSeatChangeSchema = seatSchema.pick({ seatId: true, status: true });
export type LiveSeatChange = z.infer<typeof liveSeatChangeSchema>;

/** One message of the stream: its SSE `event` name, and its `data` as JSON. */
export type LiveMessage =
  /** Connected: re-read the seat map and `GET /me` once. Sent first, and again whenever the
   * server may have missed changes, so a client never needs anything else to catch up. */
  | { event: 'sync' }
  /** These seats changed; each status is the viewer's own (`mine` included). */
  | { event: 'seats'; seats: LiveSeatChange[] }
  /** The viewer's own hold, offer or waitlist entry changed: re-read `GET /me`. */
  | { event: 'me' }
  /** A section's queue moved: a viewer waiting in it re-reads `GET /me` for the position. */
  | { event: 'queue'; section: string };

const dataSchemas = {
  sync: z.object({}),
  seats: z.object({ seats: z.array(liveSeatChangeSchema) }),
  me: z.object({}),
  queue: z.object({ section: sectionSchema }),
} as const;

/** How often the server writes a comment line on an idle stream, so no proxy closes it. */
export const LIVE_HEARTBEAT_MS = 15_000;

/** One message as an SSE frame. */
export function encodeLiveMessage(message: LiveMessage): string {
  const { event, ...data } = message;
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** The SSE comment frame written every LIVE_HEARTBEAT_MS. */
export const LIVE_HEARTBEAT = ':\n\n';

/**
 * Reads the stream's text as it arrives, in chunks cut anywhere, and returns each complete
 * message. Comments (the heartbeat), unknown events and data that does not parse are skipped,
 * so the server may add events without breaking an older page.
 */
export class LiveDecoder {
  private buffer = '';

  push(text: string): LiveMessage[] {
    this.buffer += text.replace(/\r\n?/g, '\n');
    const messages: LiveMessage[] = [];
    let end: number;
    while ((end = this.buffer.indexOf('\n\n')) !== -1) {
      const frame = this.buffer.slice(0, end);
      this.buffer = this.buffer.slice(end + 2);
      const message = parseFrame(frame);
      if (message !== undefined) messages.push(message);
    }
    return messages;
  }
}

function parseFrame(frame: string): LiveMessage | undefined {
  let event = 'message';
  const data: string[] = [];
  for (const line of frame.split('\n')) {
    if (line === '' || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  }
  if (!(event in dataSchemas)) return undefined;
  const name = event as keyof typeof dataSchemas;
  let json: unknown;
  try {
    json = JSON.parse(data.join('\n'));
  } catch {
    return undefined;
  }
  const parsed = dataSchemas[name].safeParse(json);
  return parsed.success ? ({ event: name, ...parsed.data } as LiveMessage) : undefined;
}
