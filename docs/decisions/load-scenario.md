# The load scenario: a burst, and buyers who take what is left

`pnpm load` (`tests/load/run.ts`) runs the brief's scenario with two choices the brief leaves open (ASSUMPTIONS 6.1, 6.2; owner, 2026-12-15):

- **Start window:** every user starts at a random moment within the first 5 seconds by default. `--window <seconds>` (0 to 60) spreads them out; the report prints the window used.
- **Too few free seats:** a user draws 1 to 4 seats, then picks randomly from the free seats it saw, up to that count. Only a user that sees no free seat sends no hold, counted as "found the event sold out".

**Why:** the brief's situation is a sales opening, many people after the same seats at once. A 60-second spread gave 3 to 6 contended holds per run and let about 600 users give up early, so it did not test R1 under contention.
