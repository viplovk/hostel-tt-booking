-- Migration 004: calendar-day hours model.
-- Each date is simple: e.g. open 06:00 / close 03:00 means that date shows
-- 12:00-03:00 and 06:00-24:00 (closed 03:00-06:00). After midnight belongs
-- to the next date, so the overnight allowance from migration 003 is removed:
-- a slot today must simply be in the future.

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
