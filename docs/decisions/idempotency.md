# Idempotency: the key, the request and its reply in one transaction (task 03a)

R9 and ASSUMPTIONS 3.2 in `@app/holds` (`src/respond.ts`), for `POST /events/:eventId/holds` and `POST /holds/:holdId/confirm`.

- **One transaction, the per-user lock first.** With an `Idempotency-Key`, the request takes `lockUser`, looks the key up, runs, and stores its reply in `idempotency_records`, all in one transaction. A key belongs to one user (the primary key is `(user_id, key)`), so a second request with the same key waits on the same lock, then finds the first one's reply. Two requests with one key can never both run, on one instance or two; the primary key backs it.
- **The same request** is the same method, path and body (a SHA-256 of them, the body's keys sorted, so key order does not matter). Another body, another event, another hold or another endpoint with the same key: `422 IDEMPOTENCY_KEY_REUSED`, and nothing runs. Confirm has no body: its path names the hold.
- **The first response, whatever it was.** A refusal (`409`, `404`, `400`) is stored and replayed too, even after the request would succeed. The request runs inside a savepoint, so a refusal rolls back its own writes and still stores the reply. Not stored: `429` (it did not run), `422` (it was another request), and any unexpected failure (the whole transaction rolls back, so a retry runs again).
- **Exactly the same bytes.** The body is stored as rendered by the API (`renderError` for a refusal) in a `json` column (migration `…_idempotency_response_json.sql`): `jsonb` would reorder an object's keys. Status and body replay as they were sent.
- **24 hours by the database clock.** A record older than `now() - 24 hours` is ignored and overwritten by the next request with that key. Old records are not deleted yet: a periodic cleanup is future work.
- The key is 1 to 255 printable ASCII characters; otherwise `400 INVALID_REQUEST`.
- A replay hands nothing to the workers again: only a fresh `201` enqueues the expiry job.

**Why:** a key looked up in one transaction and stored in another leaves a window where two requests both miss it and both run. Doing all three under the user's lock closes it without an "in progress" state, polling or a second lock: PostgreSQL's lock queue is the wait.
