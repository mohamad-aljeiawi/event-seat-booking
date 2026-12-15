# Chaos load results

**PASS**: long mode, seed `202` (repeat with `pnpm load:chaos long --seed 202`), run tag `o6bd`.

- Started 2026-12-15T20:02:07.993Z against http://localhost:8780 (nginx in front of both API instances).
- Crowd: 902 people over 690 s; 15389 requests; 47 database snapshots checked during the run.
- Settling: the workers settled 0m 02s after the crowd stopped. Total run time 11m 32s.
- The database clock was -26 ms ahead of this machine's (estimated from each hold's expiresAt).

## People by behaviour

| behaviour | people | holds | offers received | bookings | seats booked | waitlist joins | found nothing free |
|---|--:|--:|--:|--:|--:|--:|--:|
| decisive | 162 | 62 | 0 | 61 | 161 | 0 | 108 |
| impatient | 108 | 27 | 0 | 27 | 69 | 0 | 81 |
| bad-network | 90 | 26 | 0 | 26 | 54 | 0 | 64 |
| refresher | 90 | 33 | 0 | 29 | 70 | 0 | 57 |
| walk-away | 72 | 28 | 0 | 0 | 0 | 0 | 44 |
| changer | 72 | 56 | 0 | 5 | 8 | 0 | 59 |
| late-confirmer | 54 | 25 | 0 | 9 | 19 | 0 | 29 |
| spammer | 27 | 17 | 0 | 7 | 11 | 0 | 0 |
| two-tabs | 63 | 18 | 3 | 12 | 22 | 22 | 24 |
| queuer | 108 | 32 | 17 | 25 | 59 | 167 | 0 |
| careless | 27 | 5 | 0 | 5 | 16 | 0 | 9 |
| snooper | 27 | 0 | 0 | 0 | 0 | 0 | 0 |
| lookalike | 2 | 2 | 0 | 2 | 4 | 0 | 0 |

Names: English 319, Arabic 309, Chinese 37, Turkish 33, Devanagari 33, Korean 29, Cyrillic 29, Greek 25, Hebrew 24, Japanese 23, Thai 22, Georgian 9, Vietnamese 8, Latin, é precomposed 1, Latin, e + combining accent 1.

## Requests by endpoint and status

| endpoint | requests | answers |
|---|--:|---|
| GET /events/:id/seats | 3805 | 200 ×3801, 404 EVENT_NOT_FOUND ×4 |
| GET /me | 9067 | 200 ×9043, 400 INVALID_REQUEST ×24 |
| POST /events/:id/holds | 1561 | 429 RATE_LIMITED ×374, 409 SEAT_UNAVAILABLE ×334, 201 ×316, 409 ACTIVE_HOLD_EXISTS ×255, 409 SEAT_GAP ×159, 400 INVALID_REQUEST ×72, cut ×42, 422 IDEMPOTENCY_KEY_REUSED ×5, 404 EVENT_NOT_FOUND ×4 |
| POST /events/:id/waitlist | 235 | 201 ×189, 400 INVALID_REQUEST ×25, 409 SEATS_AVAILABLE ×13, 409 ALREADY_ON_WAITLIST ×6, 409 ACTIVE_HOLD_EXISTS ×2 |
| POST /holds/:id/confirm | 387 | 200 ×227, 404 HOLD_NOT_FOUND ×103, 409 HOLD_NOT_ACTIVE ×29, cut ×15, 409 HOLD_EXPIRED ×13 |
| DELETE /waitlist/:id | 193 | 204 ×137, 404 WAITLIST_ENTRY_NOT_FOUND ×46, 409 WAITLIST_ENTRY_NOT_ACTIVE ×10 |
| other | 6 | 404 NOT_FOUND ×6 |
| DELETE /holds/:id | 135 | 404 HOLD_NOT_FOUND ×67, 204 ×63, 409 HOLD_NOT_ACTIVE ×5 |

Answered by: api-1 7685, api-2 7683. "cut" is a request this script aborted mid-flight on purpose.

## Response times

| endpoint | answered | p50 | p95 | p99 | max |
|---|--:|--:|--:|--:|--:|
| GET /events/:id/seats | 3805 | 4 ms | 29 ms | 74 ms | 165 ms |
| GET /me | 9067 | 3 ms | 7 ms | 21 ms | 151 ms |
| POST /events/:id/holds | 1519 | 12 ms | 102 ms | 145 ms | 196 ms |
| POST /events/:id/waitlist | 235 | 7 ms | 54 ms | 91 ms | 95 ms |
| POST /holds/:id/confirm | 372 | 5 ms | 15 ms | 57 ms | 116 ms |
| DELETE /waitlist/:id | 193 | 4 ms | 31 ms | 66 ms | 107 ms |
| other | 6 | 1 ms | 3 ms | 3 ms | 3 ms |
| DELETE /holds/:id | 135 | 5 ms | 10 ms | 17 ms | 27 ms |
| **all** | 15332 | 3 ms | 29 ms | 88 ms | 196 ms |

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

- most accepted hold requests one user had inside 60 s, for certain: 10 (ليلى العلي o6bd٤٠٨); 374 requests got 429

### C8: PASS

- 660 keys sent, 78 retries answered with a stored response

## How the API answered where the docs allow more than one reading, or where it is worth seeing

- a seat the viewer booked, on the viewer’s map: booked ×180
- bad network: Confirm cut, retried with a new key: 409 HOLD_NOT_ACTIVE ×5
- bad network: Confirm cut, retried with the same key: 200 ×10
- bad network: Hold cut, retried with a new key: 409 SEAT_UNAVAILABLE ×6; 409 ACTIVE_HOLD_EXISTS ×6
- bad network: Hold cut, retried with the same key: 201 ×18; 409 SEAT_UNAVAILABLE ×9; 409 SEAT_GAP ×3
- cancel sent just after the expiry: 409 HOLD_NOT_ACTIVE ×3
- careless: a method the endpoint does not have: 404 NOT_FOUND ×3
- careless: confirm a hold id that is not a UUID: 404 HOLD_NOT_FOUND ×3
- careless: leave a waitlist entry id that is not a UUID: 404 WAITLIST_ENTRY_NOT_FOUND ×3
- careless: valid JSON sent as text/plain: 400 INVALID_REQUEST ×4
- confirm sent just after the expiry: 409 HOLD_EXPIRED ×13
- confirm sent just before the expiry: 200 ×9
- impatient: Confirm clicked 2× (no-key): 200 + 409 HOLD_NOT_ACTIVE ×4
- impatient: Confirm clicked 2× (same-key): 200 + 200 ×8
- impatient: Confirm clicked 3× (no-key): 200 + 409 HOLD_NOT_ACTIVE + 409 HOLD_NOT_ACTIVE ×7
- impatient: Confirm clicked 3× (same-key): 200 + 200 + 200 ×8
- impatient: Hold clicked 2× (new-keys): 201 + 409 ACTIVE_HOLD_EXISTS ×2
- impatient: Hold clicked 2× (no-key): 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×4; 201 + 409 ACTIVE_HOLD_EXISTS ×2; 409 SEAT_GAP + 409 SEAT_GAP ×1; 409 SEAT_GAP + 409 SEAT_UNAVAILABLE ×1
- impatient: Hold clicked 2× (same-key-changed-selection): 409 SEAT_UNAVAILABLE + 422 IDEMPOTENCY_KEY_REUSED ×1
- impatient: Hold clicked 2× (same-key): 201 + 201 ×3; 409 SEAT_GAP + 409 SEAT_GAP ×2; 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×2
- impatient: Hold clicked 3× (new-keys): 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×3; 201 + 409 ACTIVE_HOLD_EXISTS + 409 ACTIVE_HOLD_EXISTS ×2; 409 SEAT_GAP + 409 SEAT_GAP + 409 SEAT_GAP ×1
- impatient: Hold clicked 3× (no-key): 201 + 409 ACTIVE_HOLD_EXISTS + 409 ACTIVE_HOLD_EXISTS ×5; 409 SEAT_GAP + 409 SEAT_GAP + 409 SEAT_GAP ×2; 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×1
- impatient: Hold clicked 3× (same-key-changed-selection): 409 SEAT_GAP + 422 IDEMPOTENCY_KEY_REUSED + 422 IDEMPOTENCY_KEY_REUSED ×1; 201 + 422 IDEMPOTENCY_KEY_REUSED + 422 IDEMPOTENCY_KEY_REUSED ×1
- impatient: Hold clicked 3× (same-key): 201 + 201 + 201 ×4; 409 SEAT_GAP + 409 SEAT_GAP + 409 SEAT_GAP ×3; 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE + 409 SEAT_UNAVAILABLE ×3
- look-alike names (NFC and NFD): exercised ×1
- two tabs: confirm+cancel at the same moment: 204 + 409 HOLD_NOT_ACTIVE ×3; 200 + 409 HOLD_NOT_ACTIVE ×2
- two tabs: confirm+confirm at the same moment: 200 + 409 HOLD_NOT_ACTIVE ×3
- two tabs: hold+hold at the same moment: 201 + 409 ACTIVE_HOLD_EXISTS ×1
- two tabs: hold+join at the same moment: 201 + not sent ×5; 201 + 409 ACTIVE_HOLD_EXISTS ×2; 409 SEATS_AVAILABLE + 409 SEAT_UNAVAILABLE ×1; 201 + 409 SEATS_AVAILABLE ×1
- two tabs: join+join at the same moment: 201 + 409 ALREADY_ON_WAITLIST ×6; 409 SEATS_AVAILABLE + 409 SEATS_AVAILABLE ×3
- two tabs: leave+leave at the same moment: 204 + 409 WAITLIST_ENTRY_NOT_ACTIVE ×8; 409 WAITLIST_ENTRY_NOT_ACTIVE + 409 WAITLIST_ENTRY_NOT_ACTIVE ×1
- what queuers did with their offer: confirm ×10; ignore ×5; cancel ×4

## The venue at the end

- Seats, as an outsider sees the map: booked 493, held 7.
- Holds in the database: confirmed 208, cancelled 63, expired 55, active 5.
- Waitlist offers: 20 (confirmed 10, cancelled 4, active 3, expired 3).
- Waitlist entries: waiting 32, cancelled 137, offered 20.
- Bookings: 208.
