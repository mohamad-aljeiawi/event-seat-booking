-- seat_states: the one definition of whether a seat can be taken, by the database clock.
--
-- Every read and every write asks this view, so the seat map, a new hold, the gap rule and a
-- worker's offer can never disagree (docs/decisions/seat-availability.md). Nothing is stored: the
-- availability is derived from hold_seats, holds and the waitlist when the view is read.
--
--   FREE       no hold has the seat, or the hold that has it has ended (expired by the clock,
--              or cancelled) and the section has no waiting entry: free at once, before any
--              worker runs (ASSUMPTIONS 2.5). A new hold takes such a stale claim over.
--   HELD       an ACTIVE hold has it and the clock has not passed its expiry.
--   RELEASING  the hold that has it has ended and its section has a waiting entry: held back
--              for the queue until a worker hands it to an offer or frees it (ASSUMPTIONS 2.5).
--   BOOKED     a confirmed hold has it, for good.
--
-- An ACTIVE hold past expires_at counts as ended here even before anything marks it EXPIRED.

create type seat_availability as enum ('FREE', 'HELD', 'RELEASING', 'BOOKED');

create view seat_states as
  select
    s.id as seat_id,
    s.event_id,
    s.section,
    s.row_no,
    s.seat_no,
    s.label,
    -- The hold that has the seat in hold_seats, live or not; null when none does.
    hs.hold_id,
    h.user_id as holder_id,
    (case
      when hs.hold_id is null then 'FREE'
      when h.status = 'CONFIRMED' then 'BOOKED'
      when h.status = 'ACTIVE' and h.expires_at > now() then 'HELD'
      when exists (
        select 1
        from waitlist_entries w
        where w.event_id = s.event_id and w.section = s.section and w.status = 'WAITING'
      ) then 'RELEASING'
      else 'FREE'
    end)::seat_availability as availability
  from seats s
  left join hold_seats hs on hs.seat_id = s.id
  left join holds h on h.id = hs.hold_id;
