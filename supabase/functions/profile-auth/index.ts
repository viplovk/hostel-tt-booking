// Student profile login with a 4-digit PIN.
//   POST { action: "register", name, room, pin } -> creates the profile
//   POST { action: "login",    name, room, pin } -> checks the PIN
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

    if (name.length < 2) return json({ error: 'Enter your name.' }, 400);
    if (!isValidRoom(room)) {
      return json({ error: 'Write a valid room number of this hostel only (101–132, 201–230, 301–330).' }, 400);
    }
    if (!/^\d{4}$/.test(pin)) return json({ error: 'PIN must be exactly 4 digits.' }, 400);

    const hash = await pinHash(name, room, pin);

    if (action === 'register') {
      const { error } = await supabase
        .from('users')
        .insert({ name, room_number: room, pin_hash: hash });
      if (error) {
        if (error.code === '23505') {
          return json({ error: 'This profile already exists. Login with your PIN instead.' }, 409);
        }
        return json({ error: 'Could not create profile. Try again.' }, 500);
      }
      return json({ ok: true, name, room });
    }

    if (action === 'login') {
      const { data } = await supabase
        .from('users')
        .select('name, room_number, pin_hash')
        .eq('room_number', room)
        .ilike('name', name)
        .maybeSingle();
      if (!data) {
        return json({ error: 'No profile found for this name + room. Create one first.' }, 404);
      }
      if (data.pin_hash !== hash) return json({ error: 'Wrong PIN. Try again.' }, 401);
      return json({ ok: true, name: data.name, room: data.room_number });
    }

    return json({ error: 'Unknown action.' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message || 'Server error.' }, 500);
  }
});
