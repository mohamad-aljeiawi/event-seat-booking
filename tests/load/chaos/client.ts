import { HEADERS } from '@app/contracts';

import { contractProblem } from './contract.ts';

/** The routes of the brief, as the summary groups them. */
export type Endpoint =
  | 'GET /events'
  | 'GET /events/:id/seats'
  | 'GET /me'
  | 'POST /events/:id/holds'
  | 'POST /holds/:id/confirm'
  | 'DELETE /holds/:id'
  | 'POST /events/:id/waitlist'
  | 'DELETE /waitlist/:id'
  | 'other';

/** What a careless client or a snooper must get back: statuses, or `status CODE` pairs. */
export interface Expectation {
  /** For example `400 INVALID_REQUEST`, `404 HOLD_NOT_FOUND`, `201`. */
  allowed: string[];
  why: string;
  /** Which check a miss breaks. */
  check: 'C9' | 'C10';
}

export interface Exchange {
  seq: number;
  person: number;
  /** The user the server should see; null when the header is deliberately invalid or missing. */
  userId: string | null;
  endpoint: Endpoint;
  method: string;
  path: string;
  /** The body as sent, for idempotency comparisons. */
  body: string | undefined;
  key: string | undefined;
  /** Wall-clock milliseconds on this machine. */
  sentAt: number;
  receivedAt: number | undefined;
  outcome: 'response' | 'cut' | 'network-error';
  status: number | undefined;
  code: string | undefined;
  /** The response text for writes and errors; reads of the map and /me keep none. */
  text: string | undefined;
  json: unknown;
  instance: string | undefined;
  retryAfter: string | undefined;
  /** A label for the summary: `impatient:hold-same-key`, `snoop:confirm`… */
  tag: string | undefined;
  expect: Expectation | undefined;
  error: string | undefined;
  /** How the response breaks the contract, if it does. */
  problem: string | undefined;
  /** A cut request's answer the server did send but the person never got: the truth for checks. */
  lost: { status: number; code: string | undefined; text: string; json: unknown } | undefined;
}

export interface RequestOptions {
  person: number;
  /** The X-User-Id header as sent; null sends none. */
  header: string | null;
  userId: string | null;
  method: 'GET' | 'POST' | 'DELETE' | 'PUT';
  path: string;
  endpoint: Endpoint;
  /** JSON-encoded unless `rawBody` is given. */
  body?: unknown;
  rawBody?: string | undefined;
  contentType?: string | undefined;
  key?: string | undefined;
  /**
   * A connection cut mid-flight: abort this many ms after sending (the server may never see the
   * request), or `'response'` to let the server answer and lose the answer on the way back.
   */
  cut?: number | 'response' | undefined;
  tag?: string | undefined;
  expect?: Expectation | undefined;
}

const TIMEOUT_MS = 30_000;

export const wallNow = (): number => performance.timeOrigin + performance.now();

/** Sends requests as a browser would and keeps every exchange for the checks. */
export class Client {
  readonly log: Exchange[] = [];
  private seq = 0;
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async send(o: RequestOptions): Promise<Exchange> {
    const headers: Record<string, string> = {};
    if (o.header !== null) headers[HEADERS.userId] = o.header;
    if (o.key !== undefined) headers[HEADERS.idempotencyKey] = o.key;
    let body: string | undefined;
    if (o.rawBody !== undefined) body = o.rawBody;
    else if (o.body !== undefined) body = JSON.stringify(o.body);
    if (body !== undefined) headers['content-type'] = o.contentType ?? 'application/json';

    const exchange: Exchange = {
      seq: this.seq++,
      person: o.person,
      userId: o.userId,
      endpoint: o.endpoint,
      method: o.method,
      path: o.path,
      body,
      key: o.key,
      sentAt: wallNow(),
      receivedAt: undefined,
      outcome: 'response',
      status: undefined,
      code: undefined,
      text: undefined,
      json: undefined,
      instance: undefined,
      retryAfter: undefined,
      tag: o.tag,
      expect: o.expect,
      error: undefined,
      problem: undefined,
      lost: undefined,
    };
    this.log.push(exchange);

    const controller = new AbortController();
    let cut = false;
    const cutTimer =
      typeof o.cut === 'number'
        ? setTimeout(() => {
            cut = true;
            controller.abort();
          }, o.cut)
        : undefined;
    const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const init: RequestInit = { method: o.method, headers, signal: controller.signal };
      if (body !== undefined) init.body = body;
      const response = await fetch(this.baseUrl + o.path, init);
      const text = await response.text();
      exchange.receivedAt = wallNow();
      exchange.status = response.status;
      exchange.instance = response.headers.get(HEADERS.instance) ?? undefined;
      exchange.retryAfter = response.headers.get(HEADERS.retryAfter) ?? undefined;
      if (text !== '') {
        try {
          exchange.json = JSON.parse(text);
        } catch {
          exchange.json = undefined;
        }
      }
      const error = (exchange.json as { error?: { code?: unknown } } | undefined)?.error;
      if (error && typeof error.code === 'string') exchange.code = error.code;
      const keepText = o.method !== 'GET' || response.status >= 400;
      if (keepText) exchange.text = text;
    } catch (error) {
      exchange.receivedAt = wallNow();
      if (cut) exchange.outcome = 'cut';
      else {
        exchange.outcome = 'network-error';
        exchange.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      }
    } finally {
      clearTimeout(timeout);
      if (cutTimer) clearTimeout(cutTimer);
    }
    exchange.problem = contractProblem(exchange, exchange.json) ?? undefined;
    if (o.cut === 'response' && exchange.outcome === 'response') {
      exchange.lost = {
        status: exchange.status as number,
        code: exchange.code,
        text: exchange.text ?? '',
        json: exchange.json,
      };
      exchange.outcome = 'cut';
      exchange.status = undefined;
      exchange.code = undefined;
      exchange.text = undefined;
      exchange.json = undefined;
    }
    // The log keeps no seat map or /me body: thousands of them would fill the memory.
    if (o.method !== 'GET') return exchange;
    const result = { ...exchange };
    exchange.json = undefined;
    return result;
  }
}

/** `201`, or `409 SEAT_UNAVAILABLE`: how an exchange reads in expectations and the summary. */
export function statusLabel(e: Exchange): string {
  if (e.outcome === 'cut') return 'cut';
  if (e.outcome === 'network-error') return 'network error';
  return e.code === undefined ? String(e.status) : `${e.status} ${e.code}`;
}
