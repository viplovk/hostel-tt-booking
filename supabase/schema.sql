-- Hostel TT Slot Booking — Supabase schema
-- Run this once in Supabase Dashboard → SQL Editor, then set
-- VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel (and .env.local).

create extension if not exists pgcrypto;

-- Students. In demo mode the profile lives in localStorage; when you add
-- Google Auth, link auth_user_id to auth.users(id).
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique,
  name text not null check (char_length(trim(name)) >= 2),
  room_number text not null,
  -- HMAC hash of the student's 4-digit PIN (set by profile-auth function)
  pin_hash text,
  -- 10-digit phone for fast login (phone + PIN)
  phone text,
  created_at timestamptz not null default now()
);

-- One row per occupied 30-minute slot (a real booking or an admin block).
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  slot_time time not null,
  student_name text,
  room_number text,
  status text not null default 'booked' check (status in ('booked', 'blocked')),
  label text,
  -- Razorpay payment (amount in paise; 100 = ₹1)
  amount_paise int not null default 0,
  payment_status text not null default 'free'
    check (payment_status in ('free', 'pending', 'claimed', 'paid', 'failed', 'refunded')),
  payment_ref text,
  razorpay_order_id text,
  razorpay_payment_id text,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  check (
    (status = 'booked' and student_name is not null and room_number is not null)
    or status = 'blocked'
  )
);

-- Strict double-booking prevention: at most one active row per date + slot.
create unique index if not exists bookings_one_per_slot
  on public.bookings (date, slot_time)
  where status in ('booked', 'blocked');

create unique index if not exists users_phone_unique
  on public.users (phone) where phone is not null;
create unique index if not exists users_name_room_unique
  on public.users (lower(name), room_number);
create index if not exists bookings_date_idx on public.bookings (date, slot_time);
create index if not exists bookings_room_date_idx on public.bookings (room_number, date);

-- Single-row admin settings (id is always 1).
create table if not exists public.settings (
  id int primary key check (id = 1),
  max_slots_per_day int not null default 1 check (max_slots_per_day in (1, 2)),
  open_time time not null default '06:00',
  close_time time not null default '23:00',
  price_paise int not null default 100 check (price_paise >= 0),
  payments_enabled boolean not null default false,
  payment_method text not null default 'upi' check (payment_method in ('upi', 'razorpay')),
  upi_id text not null default '',
  payee_name text not null default 'Hostel TT',
  updated_at timestamptz not null default now()
);
insert into public.settings (id) values (1) on conflict (id) do nothing;

-- Rooms banned for repeat no-shows.
create table if not exists public.blocked_rooms (
  room_number text primary key,
  reason text,
  created_at timestamptz not null default now()
);

-- Optional housekeeping: delete yesterday's bookings (schedule with pg_cron).
-- delete from public.bookings where date < current_date;

-- ----------------------------- Row Level Security -----------------------------
alter table public.users enable row level security;
alter table public.bookings enable row level security;
alter table public.settings enable row level security;
alter table public.blocked_rooms enable row level security;

-- Everyone (anon key) can see the grid, settings and blocked rooms.
create policy "bookings are public" on public.bookings for select using (true);
create policy "settings are public" on public.settings for select using (true);
create policy "blocked rooms are public" on public.blocked_rooms for select using (true);

-- Students can create a booking, but not for a blocked room, not in the past,
-- and not beyond today/tomorrow. (Max-per-day and no-back-to-back are also
-- enforced in the app; tighten here with a trigger if you add real auth.)
create policy "students can book" on public.bookings
  for insert
  with check (
    status = 'booked'
    -- only real hostel rooms: 101-132, 201-230, 301-330
    and room_number ~ '^(1(0[1-9]|[12][0-9]|3[0-2])|2(0[1-9]|[12][0-9]|30)|3(0[1-9]|[12][0-9]|30))$'
    and (
      (payment_status = 'free'
        and exists (select 1 from public.settings s where s.id = 1 and s.payments_enabled = false))
      or
      (payment_status = 'pending'
        and exists (select 1 from public.settings s
                    where s.id = 1 and s.payments_enabled = true and s.payment_method = 'upi'))
    )
    and date in (current_date, current_date + 1)
    -- calendar-day hours: after midnight belongs to the next date
    and (date > current_date or slot_time > localtime)
    and not exists (
      select 1 from public.blocked_rooms br
      where upper(br.room_number) = upper(bookings.room_number)
    )
  );

-- Cancelling / admin clear / blocking / settings changes.
-- NOTE: with only the anon key + client-side PIN, these write policies are
-- necessarily permissive — the PIN keeps honest students out of the UI, but a
-- technical user could call the API directly. For real protection, enable
-- Supabase Auth (Google), add an `is_admin` claim/allowlist table, and change
-- these policies to `using (auth.jwt() ->> 'email' = 'you@example.com')`
-- (and scope booking deletes to the owner's room/name).
create policy "cancel or clear bookings" on public.bookings for delete using (true);
create policy "update bookings" on public.bookings for update using (true) with check (true);
create policy "admin can block slots" on public.bookings
  for insert with check (status = 'blocked');
create policy "admin can update settings" on public.settings
  for update using (true) with check (true);
create policy "admin can insert settings" on public.settings
  for insert with check (true);
create policy "admin manages blocked rooms" on public.blocked_rooms
  for all using (true) with check (true);
-- public.users has NO anon policies: profiles are managed only by the
-- profile-auth Edge Function (service role), so PIN hashes never leak.

-- Real-time: stream grid changes to every open phone.
alter publication supabase_realtime add table public.bookings;
alter publication supabase_realtime add table public.settings;
alter publication supabase_realtime add table public.blocked_rooms;
