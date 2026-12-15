# Load results

Run on 2026-12-15T20:37:03.559Z against http://nginx:8080 (nginx in front of both API instances).

The script **reset the data before the run**: it deleted every hold, booking, waitlist entry
and idempotency record, cleared the rate limits and resumed the workers. Every seat started free.

- Seed: `2928583437` (repeat the random choices with `pnpm load --seed 2928583437`; the races between users still differ)
- Users: 1000, each with its own id, starting at random moments within a window of 5 s (`--window`)
- Requests answered per API instance: api-2 820, api-1 820

## Result

| Measure | Value |
| --- | --- |
| Seats booked (database) | **500** of 500 (223 bookings by 223 users) |
| Double bookings found (database) | **0** |
| Failed requests | 194 of 1640: 0 real faults, 0 unexpected, the rest expected |
| 95th percentile response time | **8 ms** over all 1640 requests |
| Total run time | **5.0 s** |
| Users who found the event sold out (no free seat, no hold sent) | 583 |

Double bookings are counted by SQL on the rows, not from the responses: every seat with more
than one live claim (a confirmed hold, or an active hold before its expiry).

## Failed requests, by error code

| Code | Requests | Meaning |
| --- | ---: | --- |
| SEAT_GAP | 176 | expected: a booking rule working as designed |
| SEAT_UNAVAILABLE | 18 | expected: a booking rule working as designed |

SEAT_UNAVAILABLE: another user took a seat first (R1, R3). SEAT_GAP: the selection would leave
a single seat alone (ASSUMPTIONS 1.1), which random picks often do. A FAULT is any 5xx or
network error; anything else would be a bug in the script or the API.

## Response times

| Endpoint | Requests | p95 |
| --- | ---: | ---: |
| GET seats | 1000 | 4 ms |
| POST hold | 417 | 11 ms |
| POST confirm | 223 | 6 ms |
