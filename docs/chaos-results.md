# Chaos load results

**PASS**: quick mode, seed `48429` (repeat with `pnpm load:chaos quick --seed 48429`), run tag `xmhj`.

- Started 2026-12-15T20:37:28.471Z against http://nginx:8080 (nginx in front of both API instances).
- Crowd: 602 people over 110 s; 5045 requests; 23 database snapshots checked during the run.
- Settling: the workers settled 0m 02s after the crowd stopped. Total run time 1m 52s.
- The database clock was -8 ms ahead of this machine's (estimated from each hold's expiresAt).

## People by behaviour

| behaviour | people | holds | offers received | bookings | seats booked | waitlist joins | found nothing free |
|---|--:|--:|--:|--:|--:|--:|--:|
| decisive | 108 | 55 | 0 | 51 | 130 | 0 | 56 |
| impatient | 72 | 29 | 0 | 29 | 74 | 0 | 43 |
| bad-network | 60 | 11 | 0 | 11 | 28 | 0 | 49 |
| refresher | 60 | 25 | 0 | 23 | 61 | 0 | 35 |
| walk-away | 48 | 23 | 0 | 0 | 0 | 0 | 25 |
| changer | 48 | 56 | 0 | 6 | 13 | 0 | 32 |
| late-confirmer | 36 | 15 | 0 | 12 | 33 | 0 | 21 |
| spammer | 18 | 9 | 0 | 4 | 6 | 0 | 0 |
| two-tabs | 42 | 19 | 5 | 13 | 33 | 15 | 11 |
| queuer | 72 | 21 | 8 | 18 | 40 | 75 | 0 |
| careless | 18 | 0 | 0 | 0 | 0 | 0 | 9 |
| snooper | 18 | 0 | 0 | 0 | 0 | 0 | 0 |
| lookalike | 2 | 2 | 0 | 2 | 4 | 0 | 0 |

Names: Arabic 219, English 207, Cyrillic 25, Chinese 24, Japanese 21, Devanagari 18, Turkish 18, Thai 16, Greek 16, Korean 12, Hebrew 11, Vietnamese 7, Georgian 6, Latin, é precomposed 1, Latin, e + combining accent 1.

## Requests by endpoint and status

| endpoint | requests | answers |
|---|--:|---|
| GET /events/:id/seats | 1467 | 200 ×1464, 404 EVENT_NOT_FOUND ×3 |
| POST /events/:id/holds | 954 | 201 ×257, 429 RATE_LIMITED ×212, 409 SEAT_GAP ×144, 409 SEAT_UNAVAILABLE ×127, 409 ACTIVE_HOLD_EXISTS ×126, 400 INVALID_REQUEST ×54, cut ×28, 422 IDEMPOTENCY_KEY_REUSED ×3, 404 EVENT_NOT_FOUND ×3 |
| GET /me | 2006 | 200 ×1990, 400 INVALID_REQUEST ×16 |
| POST /events/:id/waitlist | 124 | 201 ×90, 400 INVALID_REQUEST ×17, 409 SEATS_AVAILABLE ×9, 409 ALREADY_ON_WAITLIST ×7, 409 ACTIVE_HOLD_EXISTS ×1 |
| POST /holds/:id/confirm | 300 | 200 ×190, 404 HOLD_NOT_FOUND ×73, 409 HOLD_NOT_ACTIVE ×27, cut ×10 |
| other | 4 | 404 NOT_FOUND ×4 |
| DELETE /holds/:id | 117 | 204 ×66, 404 HOLD_NOT_FOUND ×49, 409 HOLD_NOT_ACTIVE ×2 |
| DELETE /waitlist/:id | 73 | 204 ×40, 404 WAITLIST_ENTRY_NOT_FOUND ×32, 409 WAITLIST_ENTRY_NOT_ACTIVE ×1 |

Answered by: api-1 2514, api-2 2508. "cut" is a request this script aborted mid-flight on purpose.

## Response times

| endpoint | answered | p50 | p95 | p99 | max |
|---|--:|--:|--:|--:|--:|
| GET /events/:id/seats | 1467 | 4 ms | 11 ms | 34 ms | 120 ms |
| POST /events/:id/holds | 926 | 6 ms | 47 ms | 83 ms | 121 ms |
| GET /me | 2006 | 2 ms | 6 ms | 13 ms | 69 ms |
| POST /events/:id/waitlist | 124 | 6 ms | 32 ms | 59 ms | 73 ms |
| POST /holds/:id/confirm | 290 | 5 ms | 11 ms | 36 ms | 68 ms |
| other | 4 | 2 ms | 3 ms | 3 ms | 3 ms |
| DELETE /holds/:id | 117 | 4 ms | 11 ms | 12 ms | 13 ms |
| DELETE /waitlist/:id | 73 | 3 ms | 8 ms | 26 ms | 26 ms |
| **all** | 5007 | 3 ms | 12 ms | 53 ms | 121 ms |

## Checks

| | check | result |
|---|---|---|
| C1 | No seat is ever in two live claims (bookings or active holds) | PASS |
| C2 | Every booking came from a hold its owner confirmed before the hold’s expiry | PASS |
| C3 | No user ever has two active holds at once | PASS |
| C4 | No user holds seats and waits on the waitlist at the same time | PASS |
| C5 | No waitlist entry gets more than one offer; no released seat goes to two entries | PASS |
| C6 | No seat is left stuck: after settling, every seat is free, held by a live hold, or booked | PASS |
| C7 | The rate limit is never exceeded: no user has more than 10 accepted hold requests in any 60 s | PASS |
| C8 | A retry with the same Idempotency-Key never creates a second hold or booking, and returns the same response | PASS |
| C9 | Nobody can confirm or cancel someone else’s hold or waitlist entry | PASS |
| C10 | Zero 5xx responses and zero unexpected error codes | PASS |
| X1 | Every success response agrees with the database; a hold ends one way only; holds last exactly 10 minutes (R4) *(extra)* | PASS |
| X2 | What a person reads agrees with what they just did, through either API instance *(extra)* | PASS |
| X3 | Offers match their entry, and after settling no waiting entry fits its section’s free seats (R7) *(extra)* | PASS |

### C7: PASS

- most accepted hold requests one user had inside 60 s, for certain: 10 (أحمد الأحمد xmhj٣٧٨); 212 requests got 429

### C8: PASS

- 454 keys sent, 45 retries answered with a stored response

## How the API answered where the docs allow more than one reading, or where it is worth seeing

- a seat the viewer booked, on the viewer’s map: booked ×143
- bad network: Confirm cut, retried with a new key: 409 HOLD_NOT_ACTIVE ×2
- bad network: Confirm cut, retried with no key: 409 HOLD_NOT_ACTIVE ×2
- bad network: Confirm cut, retried with the same key: 200 ×6
- bad network: Hold cut, retried with a new key: 409 ACTIVE_HOLD_EXISTS ×5; 409 SEAT_UNAVAILABLE ×5
- bad network: Hold cut, retried with the same key: 409 SEAT_GAP ×8; 409 SEAT_UNAVAILABLE ×6; 201 ×4
- careless: a method the endpoint does not have: 404 NOT_FOUND ×2
- careless: confirm a hold id that is not a UUID: 404 HOLD_NOT_FOUND ×2
- careless: leave a waitlist entry id that is not a UUID: 404 WAITLIST_ENTRY_NOT_FOUND ×2
- careless: valid JSON sent as text/plain: 400 INVALID_REQUEST ×3
- impatient: Confirm clicked 2× (no-key): 200 + 409 HOLD_NOT_ACTIVE ×5
- impatient: Confirm clicked 2× (same-key): 200 + 200 ×11
- impatient: Confirm clicked 3× (no-key): 200 + 409 HOLD_NOT_ACTIVE + 409 HOLD_NOT_ACTIVE ×6
- impatient: Confirm clicked 3× (same-key): 200 + 200 + 200 ×7
- impatient: Hold clicked 2× (new-keys): 201 + 409 ACTIVE_HOLD_EXISTS ×4; 409 SEAT_GAP + 409 SEAT_GAP ×2; 409 SEAT_GAP + 409 SEAT_UNAVAILABLE ×1
- impatient: Hold clicked 2× (no-key): 201 + 409 SEAT_GAP ×1; 201 + 409 ACTIVE_HOLD_EXISTS ×1
- impatient: Hold clicked 2× (same-key-changed-selection): 409 SEAT_UNAVAILABLE + 422 IDEMPOTENCY_KEY_REUSED ×1; 201 + 201 ×1
- impatient: Hold clicked 2× (same-key): 201 + 201 ×3; 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×1; 409 SEAT_GAP + 409 SEAT_GAP ×1
- impatient: Hold clicked 3× (new-keys): 201 + 409 ACTIVE_HOLD_EXISTS + 409 ACTIVE_HOLD_EXISTS ×3
- impatient: Hold clicked 3× (no-key): 201 + 409 ACTIVE_HOLD_EXISTS + 409 ACTIVE_HOLD_EXISTS ×7; 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×1
- impatient: Hold clicked 3× (same-key-changed-selection): 409 SEAT_UNAVAILABLE + 422 IDEMPOTENCY_KEY_REUSED + 422 IDEMPOTENCY_KEY_REUSED ×1
- impatient: Hold clicked 3× (same-key): 201 + 201 + 201 ×3
- look-alike names (NFC and NFD): exercised ×1
- two tabs: confirm+cancel at the same moment: 204 + 409 HOLD_NOT_ACTIVE ×3; 200 + 409 HOLD_NOT_ACTIVE ×2
- two tabs: confirm+confirm at the same moment: 200 + 409 HOLD_NOT_ACTIVE ×3
- two tabs: hold+hold at the same moment: 201 + 409 ACTIVE_HOLD_EXISTS ×3
- two tabs: hold+join at the same moment: 201 + not sent ×5; 201 + 409 ACTIVE_HOLD_EXISTS ×1; 409 SEATS_AVAILABLE + 409 SEAT_GAP ×1
- two tabs: join+join at the same moment: 201 + 409 ALREADY_ON_WAITLIST ×7; 409 SEATS_AVAILABLE + 409 SEATS_AVAILABLE ×3
- two tabs: leave+leave at the same moment: 204 + 409 WAITLIST_ENTRY_NOT_ACTIVE ×1
- what queuers did with their offer: confirm ×7; cancel ×5; ignore ×1

## The venue at the end

- Seats, as an outsider sees the map: booked 422, held 74, free 4.
- Holds in the database: confirmed 169, cancelled 66, active 30.
- Waitlist offers: 13 (cancelled 4, active 2, confirmed 7).
- Waitlist entries: offered 13, waiting 37, cancelled 40.
- Bookings: 169.
