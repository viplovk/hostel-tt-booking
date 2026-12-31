-- Migration 002: Razorpay payments (₹1 per 30-min slot, auto-verified).
-- Run once in Supabase SQL Editor on the existing project.
-- Fresh installs: supabase/schema.sql already includes these columns.

alter table public.bookings
  add column if not exists amount_paise int not null default 0,
  add column if not exists payment_status text not null default 'free'
    check (payment_status in ('free', 'pending', 'paid', 'failed', 'refunded')),
  add column if not exists razorpay_order_id text,
  add column if not exists razorpay_payment_id text,
  add column if not exists paid_at timestamptz;

alter table public.settings
  add column if not exists price_paise int not null default 100 check (price_paise >= 0),
  add column if not exists payments_enabled boolean not null default false;

-- When payments are enabled, only the Edge Function (service role) may create
-- bookings — students can no longer insert a "free" booking directly.
drop policy if exists "students can book" on public.bookings;
create policy "students can book" on public.bookings
  for insert
  with check (
    status = 'booked'
    and payment_status = 'free'
    and date in (current_date, current_date + 1)
    and (date > current_date or slot_time > localtime)
    and exists (select 1 from public.settings s where s.id = 1 and s.payments_enabled = false)
    and not exists (
      select 1 from public.blocked_rooms br
      where upper(br.room_number) = upper(bookings.room_number)
    )
  );
