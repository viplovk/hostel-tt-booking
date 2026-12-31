-- Migration 002: payments — ₹1 per 30-min slot.
-- Default method is simple UPI-to-UPI (student pays the admin's UPI ID,
-- taps "I've paid", admin verifies in the dashboard). Razorpay auto-verified
-- checkout is also supported via the payments Edge Function if
-- payment_method is switched to 'razorpay'.
-- Run once in Supabase SQL Editor on the existing project.
-- Fresh installs: supabase/schema.sql already includes these columns.

alter table public.bookings
  add column if not exists amount_paise int not null default 0,
  add column if not exists payment_status text not null default 'free'
    check (payment_status in ('free', 'pending', 'claimed', 'paid', 'failed', 'refunded')),
  add column if not exists payment_ref text,
  add column if not exists razorpay_order_id text,
  add column if not exists razorpay_payment_id text,
  add column if not exists paid_at timestamptz;

alter table public.settings
  add column if not exists price_paise int not null default 100 check (price_paise >= 0),
  add column if not exists payments_enabled boolean not null default false,
  add column if not exists payment_method text not null default 'upi'
    check (payment_method in ('upi', 'razorpay')),
  add column if not exists upi_id text not null default '',
  add column if not exists payee_name text not null default 'Hostel TT';

-- Turn on simple UPI payments at ₹1/slot to the admin's UPI ID.
-- (Editable any time in the app's Admin settings.)
update public.settings
set payments_enabled = true,
    payment_method = 'upi',
    price_paise = 100,
    upi_id = '9958381701@mbk',
    payee_name = 'Hostel TT'
where id = 1;

-- Booking creation rules:
--  * payments off        -> free bookings from the app
--  * UPI method on       -> app creates a 'pending' hold, student pays,
--                           then marks it 'claimed' for admin verification
--  * Razorpay method on  -> only the Edge Function (service role) creates
--                           bookings, so free/pending inserts are rejected
drop policy if exists "students can book" on public.bookings;
create policy "students can book" on public.bookings
  for insert
  with check (
    status = 'booked'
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

-- Students mark their hold 'claimed' after paying; admin marks it 'paid'.
-- NOTE: like the delete policy, this is permissive under the anon key +
-- client-side admin PIN model. Tighten with Supabase Auth if abuse appears.
drop policy if exists "update bookings" on public.bookings;
create policy "update bookings" on public.bookings
  for update using (true) with check (true);
