# Hostel TT — Slot Booking

Mobile-first, minimalist booking for the hostel table tennis table. One table,
30-minute slots, no WhatsApp-group chaos.

**Live app:** https://hostel-tt-booking.vercel.app

## Features

- **Currently Playing banner** — who has the table right now + live countdown.
- **Student login** — name + room + 4-digit PIN profile, stays logged in on
  that browser, same PIN works on any phone. Only real hostel rooms are
  accepted (101–132, 201–230, 301–330); anything else gets
  "Write a valid room number of this hostel only".
- **Today / Tomorrow tabs**, fixed 30-minute slots (default 6:00 AM – 11:00 PM).
- **Slot states** — Available, Booked (name + room), Your slot (with Cancel),
  Blocked/Maintenance (striped, with reason), Past.
- **Anti-chaos rules** — max 1 slot per student per day (admin can set 2),
  no back-to-back slots, strict double-booking prevention, cancel up to
  15 minutes before start, 5-minute no-show rule in the Rules popup.
- **Admin mode** (shield icon, PIN-protected) — force-clear no-shows,
  block/unblock slots or a range of hours with a label, change max slots and
  open/close times, overview counts, block repeat no-show room numbers.
- **Online payment** — ₹1 per 30-min slot by default (price, method and
  on/off toggle in Admin settings), slot held 10 minutes while paying.
  Simple UPI-to-UPI with admin verification, or Razorpay auto-verified
  checkout via a Supabase Edge Function + webhook. See below.
- **PWA** — installable on Android/iOS (Add to Home Screen), ready to wrap
  into an APK with PWABuilder.

## Run locally

```bash
npm install
npm run dev
```

No keys needed: without Supabase env vars the app runs in **demo mode** —
bookings, settings and blocked rooms persist in `localStorage`, seeded with a
few sample bookings so the grid looks alive. Perfect for trying it out; each
phone sees only its own data.

Production build check:

```bash
npm run build
```

## Go live for real (Supabase, ~5 minutes)

Demo mode is per-device. For one shared, real-time grid for the whole hostel:

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor**, paste [`supabase/schema.sql`](supabase/schema.sql), run it.
   This creates `users`, `bookings`, `settings`, `blocked_rooms`, a unique
   index on `(date, slot_time)` so double-booking is impossible, RLS policies,
   and enables realtime.
3. In Supabase → **Project Settings → API**, copy the project URL and anon key.
4. In Vercel → your project → **Settings → Environment Variables**, set:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_ADMIN_PIN` (your private admin PIN — change it from the default!)
5. Redeploy. The banner switches from "Demo mode" to "Live for everyone" and
   bookings sync to every phone instantly.

For local dev with Supabase, copy `.env.example` to `.env.local` and fill it in.

> **Security note:** the admin PIN is checked in the browser, so it stops
> honest students, not someone reading the JS bundle / calling the Supabase API
> directly. The schema comments show how to lock writes down properly with
> Supabase Auth (Google sign-in) + an admin allowlist when you want that.

## Payments (₹1/slot)

Two methods, switchable in Admin settings; price is editable there too.
The slot is held for 10 minutes while the student pays.

**Simple UPI-to-UPI (default).** Student gets a pay sheet with QR + a
"Pay in UPI app" deep link to the admin's UPI ID (amount and note
pre-filled: `TT <date> <time> Room <room>`), taps "I've paid" (optional
UTR), and the booking is marked *claimed*. Admin matches claims against
their UPI notifications in the dashboard and taps **Mark paid** (or clears
fakes). ₹0 fees, money lands instantly. Setup: run
`supabase/migrations/002_payments.sql`, set your UPI ID in Admin settings,
toggle payments on.

**Razorpay (auto-verified).** For hands-off verification at scale:
1. Create a [Razorpay](https://razorpay.com) account and complete KYC
   (PAN + bank account). Money settles to your bank account — gateway
   payments cannot land on a personal UPI ID, and personal UPI has no API
   for auto-verification.
2. Deploy the Edge Function in `supabase/functions/payments/` (Supabase →
   Edge Functions → Deploy, name it `payments`, **Verify JWT: OFF**), and set
   its secrets: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
   `RAZORPAY_WEBHOOK_SECRET`. Secrets live only in Supabase — never in
   Vercel or the frontend.
3. In Razorpay → Settings → Webhooks, add
   `https://<project-ref>.supabase.co/functions/v1/payments/webhook`
   with events `payment.captured`, `order.paid`, `payment.failed`, using the
   same webhook secret.
4. Admin settings → method **Razorpay auto**. Test first with Razorpay test
   keys (test UPI `success@razorpay`), then swap secrets to live keys.

## Deploy on Vercel

Import this repo in Vercel — it is a standard Vite project (`vercel.json`
handles SPA routing). Every push to `main` redeploys automatically.

## Turn it into an Android APK

1. Open [pwabuilder.com](https://www.pwabuilder.com) and enter the live Vercel URL.
2. **Package for stores → Android** → download the signed APK/AAB package.
3. Share the `.apk` in the hostel group, or upload the `.aab` to Play Console.

The app ships a `manifest.json`, maskable icons (generated at build time by
`scripts/generate-icons.mjs`) and a service worker, so PWABuilder scores it as
installable out of the box.

## Tech

React + Vite + Tailwind CSS + Lucide icons. Data layer switches automatically
between Supabase (Postgres + realtime) and a localStorage fallback
(`src/lib/supabase.js`).
