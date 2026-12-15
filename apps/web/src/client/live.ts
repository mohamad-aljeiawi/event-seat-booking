import { connectLive, type LiveHandlers, type LiveSource } from '@app/live-client';

export { applySeatChanges, type LiveStatus } from '@app/live-client';

/**
 * Keeps the page live by server push (ASSUMPTIONS 4, docs/decisions/live-updates.md): the seat
 * changes, the viewer's own events, and a re-read of everything once per (re)connection. No
 * polling. Returns the function that closes the stream.
 */
export function subscribeToSeatChanges(source: LiveSource, handlers: LiveHandlers): () => void {
  return connectLive(source, handlers);
}
