# The rate limit: one sliding window per user in Redis (task 03a)

R8 and ASSUMPTIONS 3.1 in `@app/holds` (`src/rate-limit.ts`): a sorted set per user, `holds:rate:<userId>`, one member per counted hold request, scored in milliseconds by **Redis's clock** (`TIME`). One Lua script removes what is older than 60 seconds, counts, and adds the request only if fewer than 10 remain, in one atomic step. Over the limit it returns the seconds until the oldest counted request leaves the window (rounded up, at least 1): `429 RATE_LIMITED`, `Retry-After` and `retryAfterSeconds`.

- **Both instances share it** because the count is in Redis and the script is atomic there: no instance keeps a count of its own, and two requests at the same instant cannot both take the tenth place.
- **What counts:** every `POST /events/:eventId/holds` with a valid `X-User-Id` (and `Idempotency-Key`, when sent), whatever its answer: an invalid body, an unknown event, a refused seat, a `422` for a reused key. Not counted: a replay of a key's first response (ASSUMPTIONS 3.2), and a request refused before it reaches the controller (a body that is not JSON at all, a missing or invalid header).
- **Where:** without a key, before the transaction, so a limited request costs no database connection. With a key, inside the transaction after the per-user lock and the key's lookup, because only then is it known whether the request is a replay.
- A `429` is not stored as a key's first response: the request did not run.

**Why:** a sliding window is what ASSUMPTIONS 3.1 asks; a fixed per-minute counter lets 20 requests through across a minute's edge. Redis's clock, not the API's, keeps the window the same for both instances whatever their clocks say. A sorted set of at most 10 members per user is small and expires by itself (`PEXPIRE` 60 s).
