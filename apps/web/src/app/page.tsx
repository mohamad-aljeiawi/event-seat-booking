import { encodeUserId, eventListSchema, HEADERS, type Event } from '@app/contracts';
import { DEFAULT_LOCALE, messages } from '@app/i18n';

import { API_INTERNAL_URL, SERVER_USER_ID } from '../setup.ts';

// Read on every request, never at build time.
export const dynamic = 'force-dynamic';

async function loadEvent(): Promise<Event | undefined> {
  try {
    const response = await fetch(`${API_INTERNAL_URL}/events`, {
      headers: { [HEADERS.userId]: encodeUserId(SERVER_USER_ID) },
      cache: 'no-store',
    });
    if (!response.ok) return undefined;
    return eventListSchema.parse(await response.json())[0];
  } catch {
    return undefined;
  }
}

export default async function Page() {
  const t = messages[DEFAULT_LOCALE];
  const event = await loadEvent();
  return (
    <main>
      <p>{t.app.title}</p>
      {event === undefined ? <p role="alert">{t.event.loadFailed}</p> : <h1>{event.name}</h1>}
    </main>
  );
}
