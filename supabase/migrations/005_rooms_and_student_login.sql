-- Migration 005: valid hostel rooms + student PIN login.
-- Rooms that exist: 101-132, 201-230, 301-330. Nothing else.
-- Student profiles (name + room + 4-digit PIN) live in public.users;
-- PINs are stored as server-keyed HMAC hashes by the profile-auth
-- Edge Function, and the table is no longer readable with the anon key.

alter table public.users
  add column if not exists pin_hash text;

create unique index if not exists users_name_room_unique
  on public.users (lower(name), room_number);

-- Profiles are managed only by the profile-auth Edge Function (service role).
drop policy if exists "users are public" on public.users;
drop policy if exists "students can save profile" on public.users;

-- Bookings only from real hostel rooms.
drop policy if exists "students can book" on public.bookings;
create policy "students can book" on public.bookings
  for insert
  with check (
    status = 'booked'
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
    and (date > current_date or slot_time > localtime)
    and not exists (
      select 1 from public.blocked_rooms br
      where upper(br.room_number) = upper(bookings.room_number)
    )
  );
