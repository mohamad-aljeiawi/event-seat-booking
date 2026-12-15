# @app/holds

The three hold endpoints a user calls, each one transaction that takes the per-user lock first, with the rate limit (R8) and idempotency (R9) around it (`docs/decisions/rate-limit.md`, `docs/decisions/idempotency.md`).

Surface:

- `createHold(deps, { eventId, userId, idempotencyKey?, body })`: `POST /events/:eventId/holds`. Counts against the rate limit, then checks in this order (`docs/decisions/hold-check-order.md`): `EVENT_NOT_FOUND`; `INVALID_REQUEST` for the body, then for seat ids the event does not have; `ON_WAITLIST`; `ACTIVE_HOLD_EXISTS`; then locks the selection's rows, applies the gap rule (`checkGaps`), opens the hold (`openHold`), then announces it to the live streams (`publishChanges`) and hands it to the workers (`enqueueExpiry`).
- `confirmHold(deps, { holdId, userId, idempotencyKey? })`: `POST /holds/:holdId/confirm`. `endHold(…, 'CONFIRMED')` and the booking, in one transaction (R5); then announced.
- `cancelHold(deps, { holdId, userId })`: `DELETE /holds/:holdId`. `endHold(…, 'CANCELLED')`, then, after the commit, announced and `enqueueSettle('cancel')` (R6).
- `Reply`: what create and confirm answer, `{ status, body }`, refusals included: a key's first response is replayed exactly, refusals too.
- `RATE_LIMIT`, `RATE_WINDOW_SECONDS`, `rateKey(userId)`, `IDEMPOTENCY_TTL_HOURS`.

`deps` is `{ db, redis, queue, renderError, onHandOffError, onPublishError }`: the API renders refusals, so a stored one is byte for byte what was sent. All SQL is in `src/data.ts`; the rate limit is one Lua script on Redis's clock in `src/rate-limit.ts`.
