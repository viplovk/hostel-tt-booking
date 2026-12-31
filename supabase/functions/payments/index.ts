// Hostel TT payments — one Edge Function, three actions:
//   POST { action: "create-order", name, room, date, slot_time }  -> reserves the
//        slot as payment_status='pending', creates a Razorpay order, returns it.
//   POST { action: "create-order", booking_id }                   -> retry payment
//        for an existing pending booking (new Razorpay order).
//   POST { action: "verify", booking_id, razorpay_order_id,
//          razorpay_payment_id, razorpay_signature }              -> verifies the
//        checkout signature and marks the booking paid.
//   POST /webhook  (Razorpay webhook, x-razorpay-signature)       -> marks paid /
//        releases the slot on failure. This is the source of truth if the
//        student's phone dies mid-payment.
//
// Deploy with "Verify JWT" OFF (webhooks carry no JWT; every path below does
// its own validation / signature check).
// Secrets (Supabase → Edge Functions → Secrets):
//   RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are injected automatically.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);
const KEY_ID = Deno.env.get('RAZORPAY_KEY_ID') || '';
const KEY_SECRET = Deno.env.get('RAZORPAY_KEY_SECRET') || '';
const WEBHOOK_SECRET = Deno.env.get('RAZORPAY_WEBHOOK_SECRET') || '';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function istNow(): Date {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
}
const pad = (n: number) => String(n).padStart(2, '0');
const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const toMinutes = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};

async function createRazorpayOrder(amountPaise: number, receipt: string, notes: Record<string, string>) {
  const res = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + btoa(`${KEY_ID}:${KEY_SECRET}`),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.description || 'Razorpay order failed');
  return data;
}

async function markPaid(orderId: string, paymentId: string) {
  const { data } = await supabase
    .from('bookings')
    .update({ payment_status: 'paid', razorpay_payment_id: paymentId, paid_at: new Date().toISOString() })
    .eq('razorpay_order_id', orderId)
    .select('id')
    .maybeSingle();
  return data;
}

async function handleCreateOrder(body: Record<string, string>) {
  if (!KEY_ID || !KEY_SECRET) return json({ error: 'Payments are not configured yet.' }, 503);

  const { data: settings } = await supabase.from('settings').select('*').eq('id', 1).maybeSingle();
  if (!settings?.payments_enabled) return json({ error: 'Payments are not enabled.' }, 400);
  const price = settings.price_paise ?? 100;

  // Release expired payment holds so their slots free up.
  await supabase
    .from('bookings')
    .delete()
    .eq('payment_status', 'pending')
    .lt('created_at', new Date(Date.now() - 10 * 60000).toISOString());

  let booking: Record<string, string> | null = null;

  if (body.booking_id) {
    // Retry: reuse the existing pending booking.
    const { data } = await supabase.from('bookings').select('*').eq('id', body.booking_id).maybeSingle();
    if (!data || data.payment_status !== 'pending') {
      return json({ error: 'This payment hold has expired. Book the slot again.' }, 410);
    }
    booking = data;
  } else {
    const name = String(body.name || '').trim();
    const room = String(body.room || '').trim().toUpperCase();
    const date = String(body.date || '');
    const slotTime = String(body.slot_time || '');
    if (name.length < 2 || !room || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(slotTime)) {
      return json({ error: 'Invalid booking details.' }, 400);
    }
    const now = istNow();
    const today = dateKey(now);
    const tomorrow = dateKey(new Date(now.getTime() + 86400000));
    if (date !== today && date !== tomorrow) return json({ error: 'Only today and tomorrow can be booked.' }, 400);
    const overnight = toMinutes(settings.close_time.slice(0, 5)) <= toMinutes(settings.open_time.slice(0, 5));
    const afterMidnightSlot = overnight && toMinutes(slotTime) < toMinutes(settings.open_time.slice(0, 5));
    if (date === today && !afterMidnightSlot &&
        toMinutes(slotTime) <= now.getHours() * 60 + now.getMinutes()) {
      return json({ error: 'That slot has already started.' }, 400);
    }

    const { data: banned } = await supabase.from('blocked_rooms').select('room_number');
    if ((banned || []).some((b) => b.room_number.toUpperCase() === room)) {
      return json({ error: `Room ${room} is blocked by admin.` }, 403);
    }

    const { data: mine } = await supabase
      .from('bookings')
      .select('*')
      .eq('date', date)
      .eq('status', 'booked')
      .ilike('student_name', name)
      .eq('room_number', room);
    const active = (mine || []).filter((b) => b.payment_status !== 'failed');
    if (active.length >= (settings.max_slots_per_day ?? 1)) {
      return json({ error: 'Daily slot limit reached. Cancel your other slot first.' }, 409);
    }
    const normMins = (t: string) =>
      overnight && toMinutes(t) < toMinutes(settings.open_time.slice(0, 5)) ? toMinutes(t) + 1440 : toMinutes(t);
    if (active.some((b) => Math.abs(normMins(b.slot_time.slice(0, 5)) - normMins(slotTime)) === 30)) {
      return json({ error: 'No back-to-back slots — leave at least one slot gap.' }, 409);
    }

    const { data, error } = await supabase
      .from('bookings')
      .insert({
        date,
        slot_time: slotTime,
        student_name: name,
        room_number: room,
        status: 'booked',
        amount_paise: price,
        payment_status: 'pending',
      })
      .select('*')
      .single();
    if (error) {
      return json(
        { error: error.code === '23505' ? 'That slot was just taken.' : 'Could not reserve the slot.' },
        409,
      );
    }
    booking = data;
  }

  try {
    const order = await createRazorpayOrder(price, booking.id, {
      booking_id: booking.id,
      room: booking.room_number,
      slot: `${booking.date} ${String(booking.slot_time).slice(0, 5)}`,
    });
    await supabase.from('bookings').update({ razorpay_order_id: order.id }).eq('id', booking.id);
    return json({ booking_id: booking.id, order_id: order.id, amount: price, key_id: KEY_ID });
  } catch (e) {
    // Don't hold the slot if we couldn't even create the order.
    await supabase.from('bookings').delete().eq('id', booking.id);
    return json({ error: (e as Error).message }, 502);
  }
}

async function handleVerify(body: Record<string, string>) {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body;
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return json({ error: 'Missing payment details.' }, 400);
  }
  const expected = await hmacHex(KEY_SECRET, `${razorpay_order_id}|${razorpay_payment_id}`);
  if (expected !== razorpay_signature) return json({ error: 'Payment signature mismatch.' }, 400);
  const booking = await markPaid(razorpay_order_id, razorpay_payment_id);
  if (!booking) return json({ error: 'Booking not found for this payment.' }, 404);
  return json({ ok: true, booking_id: booking.id });
}

async function handleWebhook(req: Request) {
  const raw = await req.text();
  const signature = req.headers.get('x-razorpay-signature') || '';
  const expected = await hmacHex(WEBHOOK_SECRET, raw);
  if (!WEBHOOK_SECRET || expected !== signature) return json({ error: 'Bad signature.' }, 400);

  const event = JSON.parse(raw);
  const payment = event?.payload?.payment?.entity;
  if ((event.event === 'payment.captured' || event.event === 'order.paid') && payment?.order_id) {
    await markPaid(payment.order_id, payment.id);
  } else if (event.event === 'payment.failed' && payment?.order_id) {
    // Release the slot so someone else can book it.
    await supabase
      .from('bookings')
      .delete()
      .eq('razorpay_order_id', payment.order_id)
      .eq('payment_status', 'pending');
  }
  return json({ ok: true });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405);
  try {
    if (new URL(req.url).pathname.endsWith('/webhook')) return await handleWebhook(req);
    const body = await req.json();
    if (body.action === 'create-order') return await handleCreateOrder(body);
    if (body.action === 'verify') return await handleVerify(body);
    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || 'Server error.' }, 500);
  }
});
