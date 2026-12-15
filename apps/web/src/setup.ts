import 'server-only';

/** The API as the Next.js server reaches it. */
export const API_INTERNAL_URL = process.env.API_INTERNAL_URL ?? 'http://localhost:8080';

/** The X-User-Id the Next.js server sends when it reads public data for the first render. */
export const SERVER_USER_ID = 'web-server';
