# R1 is enforced by the schema (task 01)

`hold_seats` has the seat as its primary key: one row per seat while a hold has it. A booking is its confirmed hold (`bookings.hold_id` → `holds(id, 'CONFIRMED')`), and its seats are that hold's `hold_seats` rows (`booking_seats` is a view). So a seat can be in at most one hold, or one booking, at any moment, and a second claim fails with a unique violation whatever the application does. Two triggers keep a hold from leaving `ACTIVE` twice and keep booked seats from being released (R5).

Released seats lose their `hold_seats` rows; which seats an ended hold had is kept in `holds.seat_ids`, a record that decides nothing (see `holds-seat-ids-record.md`).

**Why:** the database is the only place that sees every instance and every worker at once. A rule only the application checks can be raced; a primary key cannot. It is also third normal form: nothing is stored twice.
