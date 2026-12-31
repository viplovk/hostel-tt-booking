-- Migration 006: phone number for fast login (phone + PIN).
alter table public.users
  add column if not exists phone text;

create unique index if not exists users_phone_unique
  on public.users (phone)
  where phone is not null;
