/** Where the page's live seat statuses come from. */
export interface LiveSource {
  apiUrl: string;
  eventId: string;
}

const POLL_EVERY_MS = 1000;

/**
 * Calls `onChange` whenever seat statuses may have changed, until the returned function is
 * called. For now a 1-second poll, well within the 2-second rule; a server push replaces this
 * file alone.
 */
export function subscribeToSeatChanges(_source: LiveSource, onChange: () => void): () => void {
  const timer = setInterval(onChange, POLL_EVERY_MS);
  return () => clearInterval(timer);
}
