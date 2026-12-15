# Load results

Run on 2026-12-15T18:27:30.231Z against http://localhost:8580 (nginx in front of both API instances).

The script **reset the data before the run**: it deleted every hold, booking, waitlist entry
and idempotency record, cleared the rate limits and resumed the workers. Every seat started free.

- Seed: `834857642` (repeat the random choices with `pnpm load --seed 834857642`; the races between users still differ)
- Users: 1000, each with its own id, starting at random moments within 60 s
- Requests answered per API instance: api-2 790, api-1 790

## Result

| Measure | Value |
| --- | --- |
| Seats booked (database) | **500** of 500 (216 bookings by 216 users) |
| Double bookings found (database) | **0** |
| Failed requests | 148 of 1580: 0 real faults, 0 unexpected, the rest expected |
| 95th percentile response time | **11 ms** over all 1580 requests |
| Total run time | **60.0 s** |
| Users who found too few free seats to try | 636 |

Double bookings are counted by SQL on the rows, not from the responses: every seat with more
than one live claim (a confirmed hold, or an active hold before its expiry).

## Failed requests, by error code

| Code | Requests | Meaning |
| --- | ---: | --- |
| SEAT_GAP | 145 | expected: a booking rule working as designed |
| SEAT_UNAVAILABLE | 3 | expected: a booking rule working as designed |

SEAT_UNAVAILABLE: another user took a seat first (R1, R3). SEAT_GAP: the selection would leave
a single seat alone (ASSUMPTIONS 1.1), which random picks often do. A FAULT is any 5xx or
network error; anything else would be a bug in the script or the API.

## Response times

| Endpoint | Requests | p95 |
| --- | ---: | ---: |
| GET seats | 1000 | 10 ms |
| POST hold | 364 | 12 ms |
| POST confirm | 216 | 8 ms |
