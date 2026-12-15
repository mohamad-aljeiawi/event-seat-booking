-- holds.seat_ids: the seats a hold was created with, kept for good.
--
-- A deliberate denormalization (docs/decisions/holds-seat-ids-record.md). hold_seats stays the
-- only truth for who has a seat now, and loses an ended hold's rows when its seats are released.
-- Support and debugging still need to know which seats an ended hold had, so the hold records
-- them in the INSERT that creates it: no extra write. No rule, query or check may use this column
-- to decide availability; it is a record, not a claim.

alter table holds add column seat_ids text[];

-- No endpoint creates holds before this migration; a hold that still has its seats gets them.
update holds h
set seat_ids = (
  select array_agg(s.label order by s.section, s.row_no, s.seat_no)
  from hold_seats hs
  join seats s on s.id = hs.seat_id
  where hs.hold_id = h.id
);

alter table holds
  alter column seat_ids set not null,
  add constraint holds_seat_ids_count check (cardinality(seat_ids) between 1 and 6),
  add constraint holds_seat_ids_no_null check (array_position(seat_ids, null) is null);

-- The record never changes after the hold is created.
create function holds_seat_ids_immutable() returns trigger
language plpgsql as $$
begin
  if new.seat_ids is distinct from old.seat_ids then
    raise exception 'hold % keeps the seats it was created with', old.id
      using errcode = 'integrity_constraint_violation';
  end if;
  return new;
end;
$$;

create trigger holds_seat_ids_immutable
  before update of seat_ids on holds
  for each row execute function holds_seat_ids_immutable();
