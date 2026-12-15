-- The initial schema: the event, its seats, holds, bookings, the waitlist and idempotency records.
--
-- What the database itself guarantees, whatever the application code does, is marked:
--   [R1] a seat belongs to at most one hold or booking at any moment;
--   [R2] a user has at most one active hold per event;
--   [R5] a hold leaves ACTIVE once, and a booked hold stays CONFIRMED;
--   [R7] a waitlist entry gets at most one offer, and a seat goes to at most one offer.
-- The application keeps the rest (seat counts per hold, the gap rule, the queue order) inside
-- one transaction with the affected rows locked.
--
-- Every time is a timestamptz written by the database clock (now()), never by a server.
-- Every fixed set of values is a native enum type, in UPPERCASE; the API's lowercase values are
-- mapped in packages/database/src/enums.ts only, and `pnpm enums` fails if the two drift apart.

create type hold_status as enum ('ACTIVE', 'CONFIRMED', 'EXPIRED', 'CANCELLED');

create type waitlist_status as enum ('WAITING', 'OFFERED', 'CANCELLED');

create table events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name <> ''),
  starts_at timestamptz not null,
  timezone text not null check (timezone <> ''),
  created_at timestamptz not null default now()
);

create table sections (
  event_id uuid not null references events (id),
  code text not null check (code ~ '^[A-Z]$'),
  primary key (event_id, code)
);

create table seats (
  id integer primary key generated always as identity,
  event_id uuid not null,
  section text not null,
  row_no smallint not null check (row_no > 0),
  seat_no smallint not null check (seat_no > 0),
  -- The public seat id, `B-4-7`. Computed by the database, so it can never disagree.
  label text not null generated always as (section || '-' || row_no::text || '-' || seat_no::text) stored,
  foreign key (event_id, section) references sections (event_id, code),
  unique (event_id, section, row_no, seat_no),
  unique (event_id, label)
);

create table waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  -- The order people joined in. A sequence, so two entries in the same instant still have an order.
  queue_no integer not null unique generated always as identity,
  event_id uuid not null,
  user_id text not null check (char_length(user_id) between 1 and 50),
  section text not null,
  seat_count smallint not null check (seat_count between 1 and 6),
  status waitlist_status not null default 'WAITING',
  joined_at timestamptz not null default now(),
  foreign key (event_id, section) references sections (event_id, code)
);

-- ASSUMPTIONS 2.2: one waiting entry per user for the whole event.
create unique index waitlist_entries_one_waiting_per_user
  on waitlist_entries (event_id, user_id) where status = 'WAITING';

create index waitlist_entries_queue
  on waitlist_entries (event_id, section, queue_no) where status = 'WAITING';

create table holds (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events (id),
  user_id text not null check (char_length(user_id) between 1 and 50),
  status hold_status not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  -- When the hold left ACTIVE (confirmed, expired or cancelled).
  ended_at timestamptz,
  -- Set when the hold is a waitlist offer.
  -- [R7] unique: an entry gets at most one offer.
  waitlist_entry_id uuid unique references waitlist_entries (id),
  constraint holds_expiry_after_creation check (expires_at > created_at),
  constraint holds_ended_at_matches_status check ((status = 'ACTIVE') = (ended_at is null)),
  -- The target of bookings' foreign key below.
  constraint holds_id_status_key unique (id, status)
);

-- [R2] At most one active hold per user per event.
create unique index holds_one_active_per_user on holds (event_id, user_id) where status = 'ACTIVE';

create index holds_active_by_expiry on holds (expires_at) where status = 'ACTIVE';
create index holds_by_user on holds (user_id, event_id);

-- [R5] A hold leaves ACTIVE once and then never changes status. With the conditional updates
-- (`where status = 'ACTIVE'`), a confirm and an expiry racing on one hold cannot both win.
create function holds_status_changes_once() returns trigger
language plpgsql as $$
begin
  if new.status is distinct from old.status and old.status <> 'ACTIVE' then
    raise exception 'hold % is already %, it cannot become %', old.id, old.status, new.status
      using errcode = 'integrity_constraint_violation';
  end if;
  return new;
end;
$$;

create trigger holds_status_changes_once
  before update of status on holds
  for each row execute function holds_status_changes_once();

-- The seats a hold has right now. A row exists from the moment the hold takes the seat until its
-- seats are released (after an expiry or a cancel, by a worker when the section has a queue), and
-- for good once the hold is confirmed: a booking is its confirmed hold's seats.
create table hold_seats (
  -- [R1] The seat is the primary key: one row per seat, so no seat is ever in two holds, or in a
  -- hold and a booking. A second claim on a seat fails with a unique violation.
  -- [R7] An offer is a hold too, so a released seat goes to at most one offer.
  seat_id integer primary key references seats (id),
  hold_id uuid not null references holds (id)
);

create index hold_seats_by_hold on hold_seats (hold_id);

-- [R1][R5] Booked seats stay booked: a confirmed hold's seats can never be released or moved.
create function hold_seats_keep_booked() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from holds where id = old.hold_id and status = 'CONFIRMED') then
    raise exception 'seat % is booked by hold %, it cannot be released', old.seat_id, old.hold_id
      using errcode = 'integrity_constraint_violation';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger hold_seats_keep_booked
  before update or delete on hold_seats
  for each row execute function hold_seats_keep_booked();

create table bookings (
  id uuid primary key default gen_random_uuid(),
  -- A booking is the confirmed form of exactly one hold.
  hold_id uuid not null unique,
  hold_status hold_status not null default 'CONFIRMED' check (hold_status = 'CONFIRMED'),
  created_at timestamptz not null default now(),
  -- [R5] A booking can only point at a confirmed hold, and while it does the hold's status
  -- cannot change: never a booking for an expired hold.
  constraint bookings_hold_is_confirmed
    foreign key (hold_id, hold_status) references holds (id, status)
);

-- A booking's seats are its confirmed hold's seats. A view, so they are stored once.
create view booking_seats as
  select b.id as booking_id, hs.seat_id
  from bookings b
  join hold_seats hs on hs.hold_id = b.hold_id;

-- R9: the first response to a (user, Idempotency-Key), replayed for 24 hours.
create table idempotency_records (
  user_id text not null check (char_length(user_id) between 1 and 50),
  key text not null check (char_length(key) between 1 and 255),
  -- A hash of the method, the path and the body: the same key with another request is refused.
  request_hash text not null,
  -- Both null while the first request is still running.
  response_status smallint,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, key),
  constraint idempotency_records_response_complete
    check ((response_status is null) = (response_body is null))
);

create index idempotency_records_by_age on idempotency_records (created_at);
