-- Migration 003: overnight booking hours (e.g. open 06:00, close 03:00).
-- After-midnight slots (00:00–02:30) belong to the previous day's session:
-- a booking with date = today and slot_time = 01:00 means tonight 1 AM.
-- The old insert policy rejected those because 01:00 <= current time in the
-- evening. Allow slot_time earlier than open_time when close <= open.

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
    and (
      date > current_date
      or slot_time > localtime
      -- overnight: after-midnight slot booked during the evening session
      or exists (
        select 1 from public.settings s
        where s.id = 1
          and s.close_time <= s.open_time
          and bookings.slot_time < s.open_time
      )
    )
    and not exists (
      select 1 from public.blocked_rooms br
      where upper(br.room_number) = upper(bookings.room_number)
    )
  );
