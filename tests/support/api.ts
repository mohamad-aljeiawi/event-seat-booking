import { encodeUserId, eventListSchema, HEADERS } from '@app/contracts';

import { env } from './env.ts';

export interface ApiResponse {
  status: number;
  headers: Headers;
  body: unknown;
  /** Which API instance answered (X-Instance-Id). */
  instance: string | null;
  /** Milliseconds from sending to the full body. */
  ms: number;
}

export interface RequestOptions {
  /** The user, sent percent-encoded in X-User-Id as the page sends it; `null` sends none. */
  userId: string | null;
  body?: unknown;
  headers?: Record<string, string>;
}

/** One HTTP request to the API through nginx, as a client would send it. */
export async function api(
  method: string,
  path: string,
  { userId, body, headers = {} }: RequestOptions,
): Promise<ApiResponse> {
  const started = performance.now();
  const response = await fetch(`${env.apiUrl}${path}`, {
    method,
    headers: {
      ...(userId === null ? {} : { [HEADERS.userId]: encodeUserId(userId) }),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    headers: response.headers,
    body: text === '' ? undefined : JSON.parse(text),
    instance: response.headers.get(HEADERS.instance),
    ms: performance.now() - started,
  };
}

/** The seeded event's id, read from GET /events. */
export async function seededEventId(): Promise<string> {
  const { body } = await api('GET', '/events', { userId: 'tests' });
  const [event] = eventListSchema.parse(body);
  if (event === undefined) throw new Error('no event: did the seed run?');
  return event.id;
}
