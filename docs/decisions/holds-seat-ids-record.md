# holds.seat_ids: a permanent record of a hold's seats (owner, 2026-12-15)

`holds.seat_ids` (`text[]`, the public seat ids such as `B-4-7`) records the seats a hold was created with. It is written in the same INSERT that creates the hold and never changes afterwards: a trigger refuses any update, `NOT NULL` makes the INSERT write it, and a check keeps it to 1 to 6 non-null ids. Migration `20261215161233_holds_seat_ids.sql`.

**A deliberate denormalization.** The same seats are, while the hold has them, also its `hold_seats` rows. It is allowed because the two say different things: `hold_seats` is who has a seat **now**, and stays the only source of truth for that (the seat is its primary key, R1); `seat_ids` is what the hold **asked for**, kept after its seats are released. No rule, query or check may use `seat_ids` to decide availability or ownership.

**Why:** releasing a hold deletes its `hold_seats` rows, so without this column nobody could tell which seats an expired or cancelled hold had. Support ("my seats disappeared") and debugging need exactly that.

**Why it costs no extra write:** the ids go into the hold's own INSERT, which happens anyway. Releasing a hold still writes only what it wrote before: the hold's status, and the deletion of its `hold_seats` rows. No history table, no trigger that copies rows, nothing written at release.
