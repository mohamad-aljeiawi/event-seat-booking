import { encodeUserId, eventListSchema, HEADERS, type Event } from '@app/contracts';

import { BookingPage } from '../client/BookingPage.tsx';
import { API_INTERNAL_URL, PUBLIC_API_URL, SERVER_USER_ID } from '../setup.ts';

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
  return <BookingPage event={await loadEvent()} apiUrl={PUBLIC_API_URL} />;
}
