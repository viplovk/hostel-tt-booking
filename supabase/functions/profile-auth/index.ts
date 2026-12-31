// Student profile login with a 4-digit PIN.
//   POST { action: "register", name, room, phone, pin } -> creates the profile
//   POST { action: "login",    phone, pin }             -> fast login
//   POST { action: "login",    name, room, pin }        -> checks the PIN
// PINs are stored only as an HMAC hash keyed with the service-role key
// (server-only), and the users table is not readable via the anon key.
// Deploy with "Verify JWT" OFF; this function validates everything itself.

import { createClient } from 'jsr:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(Deno.env.get('SUPABASE_URL')!, SERVICE_KEY);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

// Hostel rooms: 101-132, 201-230, 301-330. Nothing else exists.
export function isValidRoom(room: string): boolean {
  if (!/^\d+$/.test(room)) return false;
  const n = Number(room);
  return (n >= 101 && n <= 132) || (n >= 201 && n <= 230) || (n >= 301 && n <= 330);
}

async function pinHash(name: string, room: string, pin: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(SERVICE_KEY),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${name.toLowerCase()}|${room}|${pin}`),
  );
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only.' }, 405);

  try {
    const body = await req.json();
    const action = String(body.action || '');
    const name = String(body.name || '').trim();
    const room = String(body.room || '').trim();
    const pin = String(body.pin || '');
    const phone = String(body.phone || '').replace(/[^0-9]/g, '').replace(/^91(?=\d{10}$)/, '');

    // Admin actions (Registered students list + reset PIN). The admin PIN is
    // checked against the ADMIN_PIN secret; student PINs are never returned.
    if (action === 'admin_list' || action === 'admin_reset_pin') {
      const adminPin = Deno.env.get('ADMIN_PIN');
      if (!adminPin) return json({ error: 'ADMIN_PIN secret is not set in Supabase.' }, 500);
      if (String(body.admin_pin || '') !== adminPin) return json({ error: 'Wrong admin PIN.' }, 401);
      if (action === 'admin_list') {
        const { data, error } = await supabase
          .from('users')
          .select('id, name, room_number, phone, created_at')
          .order('created_at', { ascending: true });
        if (error) return json({ error: 'Could not load students.' }, 500);
        return json({ ok: true, students: data });
      }
      const newPin = String(body.new_pin || '');
      if (!/^\d{4}$/.test(newPin)) return json({ error: 'New PIN must be exactly 4 digits.' }, 400);
      const { data: user } = await supabase
        .from('users')
        .select('id, name, room_number')
        .eq('id', String(body.user_id || ''))
        .maybeSingle();
      if (!user) return json({ error: 'Student not found.' }, 404);
      const hash = await pinHash(user.name, user.room_number, newPin);
      const { error } = await supabase.from('users').update({ pin_hash: hash }).eq('id', user.id);
      if (error) return json({ error: 'Could not reset PIN.' }, 500);
      return json({ ok: true, name: user.name, room: user.room_number });
    }

    if (!/^\d{4}$/.test(pin)) return json({ error: 'PIN must be exactly 4 digits.' }, 400);

    if (action === 'register') {
      if (name.length < 2) return json({ error: 'Enter your name.' }, 400);
      if (!isValidRoom(room)) {
        return json({ error: 'Write a valid room number of this hostel only (101–132, 201–230, 301–330).' }, 400);
      }
      if (!/^[6-9]\d{9}$/.test(phone)) {
        return json({ error: 'Enter a valid 10-digit phone number.' }, 400);
      }
      const hash = await pinHash(name, room, pin);
      const { error } = await supabase
        .from('users')
        .insert({ name, room_number: room, phone, pin_hash: hash });
      if (error) {
        if (error.code === '23505') {
          return json({ error: 'This profile or phone number already exists. Login with your PIN instead.' }, 409);
        }
        return json({ error: 'Could not create profile. Try again.' }, 500);
      }
      return json({ ok: true, name, room, phone });
    }

    if (action === 'login') {
      // Fast login: phone + PIN. Fallback: name + room + PIN.
      const query = supabase.from('users').select('name, room_number, phone, pin_hash');
      const { data } = phone
        ? await query.eq('phone', phone).maybeSingle()
        : await query.eq('room_number', room).ilike('name', name).maybeSingle();
      if (!data) {
        return json({
          error: phone
            ? 'No profile found for this phone number. Create one first.'
            : 'No profile found for this name + room. Create one first.',
        }, 404);
      }
      const hash = await pinHash(data.name, data.room_number, pin);
      if (data.pin_hash !== hash) return json({ error: 'Wrong PIN. Try again.' }, 401);
      return json({ ok: true, name: data.name, room: data.room_number, phone: data.phone });
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || 'Server error.' }, 500);
  }
});
