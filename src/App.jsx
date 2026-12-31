import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban, CalendarDays, Check, ChevronRight, CircleHelp, Clock, Crown, DoorOpen,
  Lock, Shield, ShieldOff, Timer, Trash2, User, Wifi, WifiOff, Wrench, X,
} from 'lucide-react';
import { ADMIN_PIN, isSupabaseConfigured, supabase } from './lib/supabase.js';
import QRCode from 'react-qr-code';

/* ---------------------------------- helpers --------------------------------- */

const pad = (n) => String(n).padStart(2, '0');
const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
const toMinutes = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toTime = (mins) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
const fmtTime = (t) => {
  const mins = (typeof t === 'string' ? toMinutes(t) : t) % 1440;
  const h24 = Math.floor(mins / 60);
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad(mins % 60)} ${suffix}`;
};
const slotDateTime = (date, slotTime) => new Date(`${date}T${slotTime}:00`);
const normRoom = (r) => String(r || '').trim().toUpperCase();
// Hostel rooms that exist: 101-132, 201-230, 301-330.
const isValidRoom = (r) => {
  const room = String(r || '').trim();
  if (!/^\d+$/.test(room)) return false;
  const n = Number(room);
  return (n >= 101 && n <= 132) || (n >= 201 && n <= 230) || (n >= 301 && n <= 330);
};
const INVALID_ROOM_MSG = 'Write a valid room number of this hostel only (101–132, 201–230, 301–330).';
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function load(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}

const DEFAULT_SETTINGS = {
  max_slots_per_day: 1, open_time: '06:00', close_time: '23:00',
  price_paise: 100, payments_enabled: false,
  payment_method: 'upi', upi_id: '9958381701@mbk', payee_name: 'Hostel TT',
};
const fmtPrice = (paise) => (paise % 100 === 0 ? `₹${paise / 100}` : `₹${(paise / 100).toFixed(2)}`);

function loadRazorpayCheckout() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true);
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

function seedBookings() {
  const today = dateKey(new Date());
  const tomorrow = dateKey(addDays(new Date(), 1));
  const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
  const mk = (date, slot_time, student_name, room_number, status = 'booked', label = null) =>
    ({ id: uid(), date, slot_time, student_name, room_number, status, label });
  const samples = [
    mk(today, '10:00', 'Aarav', '214'),
    mk(today, '17:30', 'Kabir', '108'),
    mk(today, '18:30', 'Rohan', '312'),
    mk(today, '19:30', 'Dev', '205'),
    mk(tomorrow, '07:00', 'Arjun', '121'),
    mk(tomorrow, '18:30', 'Nikhil', '330'),
    mk(tomorrow, '16:00', null, null, 'blocked', 'Tournament'),
    mk(tomorrow, '16:30', null, null, 'blocked', 'Tournament'),
  ];
  // Keep today's samples in the future so the demo always looks alive.
  return samples.filter((b) => b.date !== today || toMinutes(b.slot_time) > nowMins);
}

/* ----------------------------------- app ------------------------------------ */

export default function App() {
  const [now, setNow] = useState(() => new Date());
  const [profile, setProfile] = useState(() => {
    const saved = load('tt-profile', null);
    return saved && isValidRoom(saved.room) ? saved : null;
  });
  const [dateOffset, setDateOffset] = useState(0);
  const [filter, setFilter] = useState('all');
  const [bookings, setBookings] = useState(() =>
    isSupabaseConfigured ? [] : load('tt-bookings', null) ?? seedBookings());
  const [settings, setSettings] = useState(() =>
    isSupabaseConfigured ? DEFAULT_SETTINGS : { ...DEFAULT_SETTINGS, ...load('tt-settings', {}) });
  const [blockedRooms, setBlockedRooms] = useState(() => isSupabaseConfigured ? [] : load('tt-blocked-rooms', []));
  const [live, setLive] = useState(false);
  const [connectFailed, setConnectFailed] = useState(false);
  const connecting = isSupabaseConfigured && !live && !connectFailed;
  const [admin, setAdmin] = useState(false);
  const [toast, setToast] = useState(null);

  const [showProfile, setShowProfile] = useState(() => {
    const saved = load('tt-profile', null);
    return !(saved && isValidRoom(saved.room));
  });
  const [showRules, setShowRules] = useState(false);
  const [showPin, setShowPin] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [confirmSlot, setConfirmSlot] = useState(null); // slot_time string
  const [paySheet, setPaySheet] = useState(null); // { bookingId, date, slotTime }
  const pendingSlot = useRef(null);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!live) return;
    bookings
      .filter((b) => b.payment_status === 'pending' && b.created_at &&
        Date.now() - new Date(b.created_at).getTime() > 10 * 60000)
      .forEach((b) => deleteBooking(b.id).catch(() => {}));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(t);
  }, [toast]);

  /* ------------------------------ data layer ------------------------------ */
  // Demo mode persists to localStorage. With Supabase env vars set, the same
  // state is hydrated from Postgres and kept fresh over realtime.
  useEffect(() => { if (!isSupabaseConfigured) save('tt-bookings', bookings); }, [bookings]);
  useEffect(() => { if (!isSupabaseConfigured) save('tt-settings', settings); }, [settings]);
  useEffect(() => { if (!isSupabaseConfigured) save('tt-blocked-rooms', blockedRooms); }, [blockedRooms]);

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;

    async function fetchAll() {
      const from = dateKey(new Date());
      const [b, s, r] = await Promise.all([
        supabase.from('bookings').select('*').gte('date', from).order('date').order('slot_time'),
        supabase.from('settings').select('*').eq('id', 1).maybeSingle(),
        supabase.from('blocked_rooms').select('room_number'),
      ]);
      if (cancelled) return;
      if (b.error) throw b.error;
      setBookings((b.data || []).map((row) => ({ ...row, slot_time: row.slot_time.slice(0, 5) })));
      if (s.data) {
        setSettings({
          max_slots_per_day: s.data.max_slots_per_day,
          open_time: s.data.open_time.slice(0, 5),
          close_time: s.data.close_time.slice(0, 5),
          price_paise: s.data.price_paise ?? 100,
          payments_enabled: Boolean(s.data.payments_enabled),
          payment_method: s.data.payment_method || 'upi',
          upi_id: s.data.upi_id || '',
          payee_name: s.data.payee_name || 'Hostel TT',
        });
      }
      if (r.data) setBlockedRooms(r.data.map((x) => x.room_number));
      setLive(true);
    }

    fetchAll().catch(() => {
      if (cancelled) return;
      setConnectFailed(true);
      setBookings(load('tt-bookings', null) ?? seedBookings());
      setToast('Could not reach Supabase — running in demo mode on this device.');
    });

    const channel = supabase
      .channel('tt-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, fetchAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blocked_rooms' }, fetchAll)
      .subscribe();

    return () => { cancelled = true; supabase.removeChannel(channel); };
  }, []);

  async function insertBooking(entry) {
    if (live) {
      const { data, error } = await supabase.from('bookings').insert(entry).select().single();
      if (error) throw error;
      const created = { ...data, slot_time: data.slot_time.slice(0, 5) };
      setBookings((prev) => [...prev.filter((b) => b.id !== created.id), created]);
      return created;
    }
    const created = { ...entry, id: uid(), created_at: new Date().toISOString() };
    setBookings((prev) => [...prev, created]);
    return created;
  }

  async function updateBooking(id, patch) {
    if (live) {
      const { error } = await supabase.from('bookings').update(patch).eq('id', id);
      if (error) throw error;
    }
    setBookings((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  }

  async function deleteBooking(id) {
    if (live) {
      const { error } = await supabase.from('bookings').delete().eq('id', id);
      if (error) throw error;
    }
    setBookings((prev) => prev.filter((b) => b.id !== id));
  }

  /* ------------------------------- derived -------------------------------- */
  const visibleBookings = bookings.filter(
    (b) => !(b.payment_status === 'pending' && b.created_at &&
      Date.now() - new Date(b.created_at).getTime() > 10 * 60000)
  );
  const selectedDate = dateKey(addDays(now, dateOffset));
  const todayKey = dateKey(now);

  // Calendar-day hours: close <= open means the day wraps past midnight in
  // simple calendar terms. E.g. open 06:00, close 03:00 -> each date shows
  // 12:00 AM-3:00 AM, closed 3-6 AM, then 6:00 AM-12:00 AM.
  const overnight = toMinutes(settings.close_time) <= toMinutes(settings.open_time);
  const slotDT = (date, slotTime) => slotDateTime(date, slotTime);
  const slots = useMemo(() => {
    const list = [];
    const start = toMinutes(settings.open_time);
    const end = toMinutes(settings.close_time);
    if (end <= start) {
      for (let m = 0; m + 30 <= end; m += 30) list.push(toTime(m));
      for (let m = start; m + 30 <= 1440; m += 30) list.push(toTime(m));
    } else {
      for (let m = start; m + 30 <= end; m += 30) list.push(toTime(m));
    }
    return list;
  }, [settings.open_time, settings.close_time]);

  const bySlot = useMemo(() => {
    const map = new Map();
    visibleBookings.filter((b) => b.date === selectedDate).forEach((b) => map.set(b.slot_time, b));
    return map;
  }, [visibleBookings, selectedDate]);

  const isMine = (b) => Boolean(
    profile && b && b.status === 'booked' &&
    normRoom(b.room_number) === normRoom(profile.room) &&
    String(b.student_name || '').trim().toLowerCase() === profile.name.trim().toLowerCase()
  );

  const myBookings = visibleBookings
    .filter((b) => isMine(b) && slotDT(b.date, b.slot_time) > addDays(now, -1))
    .sort((a, b) => slotDT(a.date, a.slot_time) - slotDT(b.date, b.slot_time));

  const nowMins = now.getHours() * 60 + now.getMinutes();
  const sessionDate = todayKey;
  const currentSlot = slots.find((s) => {
    const start = slotDT(sessionDate, s).getTime();
    return start <= now.getTime() && now.getTime() < start + 30 * 60000;
  });
  const currentEntry = currentSlot
    ? visibleBookings.find((b) => b.date === sessionDate && b.slot_time === currentSlot)
    : null;
  const nextBooking = visibleBookings
    .filter((b) => b.status === 'booked' && slotDT(b.date, b.slot_time) > now)
    .sort((a, b) => slotDT(a.date, a.slot_time) - slotDT(b.date, b.slot_time))[0];
  const countdown = currentSlot
    ? Math.max(0, Math.floor((slotDT(sessionDate, currentSlot).getTime() + 30 * 60000 - now.getTime()) / 1000))
    : 0;
  const countdownLabel = `${pad(Math.floor(countdown / 60))}:${pad(countdown % 60)}`;

  const freeCount = slots.filter((s) => !bySlot.has(s) && slotDT(selectedDate, s) > now).length;
  const bookedCount = [...bySlot.values()].filter((b) => b.status === 'booked').length;

  /* ------------------------------- actions -------------------------------- */
  function bookingError(slotTime) {
    if (!profile) return 'Add your name and room number first.';
    if (blockedRooms.map(normRoom).includes(normRoom(profile.room))) {
      return `Room ${normRoom(profile.room)} is blocked by admin. Talk to the admin to get unblocked.`;
    }
    if (slotDT(selectedDate, slotTime) <= now) return 'That slot has already started.';
    if (bySlot.has(slotTime)) return 'That slot was just taken.';
    const mineThatDay = visibleBookings.filter((b) => b.date === selectedDate && isMine(b));
    if (mineThatDay.length >= settings.max_slots_per_day) {
      return `Max ${settings.max_slots_per_day} slot${settings.max_slots_per_day > 1 ? 's' : ''} per student per day. Cancel your other slot first.`;
    }
    if (mineThatDay.some((b) => Math.abs(toMinutes(b.slot_time) - toMinutes(slotTime)) === 30)) {
      return 'No back-to-back slots — leave at least one slot gap.';
    }
    return null;
  }

  function tapSlot(slotTime) {
    const entry = bySlot.get(slotTime);
    if (entry || slotDT(selectedDate, slotTime) <= now) return;
    if (!profile) {
      pendingSlot.current = slotTime;
      setShowProfile(true);
      return;
    }
    const err = bookingError(slotTime);
    if (err) { setToast(err); return; }
    setConfirmSlot(slotTime);
  }

  async function payWithRazorpay(orderRequest) {
    const { data, error } = await supabase.functions.invoke('payments', { body: orderRequest });
    if (error || data?.error) {
      let message = data?.error;
      if (!message && error?.context) {
        try { message = (await error.context.json())?.error; } catch { /* keep generic */ }
      }
      throw new Error(message || 'Could not start payment. Try again.');
    }
    if (!(await loadRazorpayCheckout())) throw new Error('Payment page failed to load. Check your connection.');
    return new Promise((resolve) => {
      const rzp = new window.Razorpay({
        key: data.key_id,
        amount: data.amount,
        currency: 'INR',
        name: 'Hostel TT',
        description: 'Table tennis slot booking',
        order_id: data.order_id,
        prefill: { name: profile?.name || '' },
        theme: { color: '#f59e0b' },
        handler: async (response) => {
          const { data: verified, error: verifyError } = await supabase.functions.invoke('payments', {
            body: { action: 'verify', booking_id: data.booking_id, ...response },
          });
          if (verifyError || verified?.error) {
            setToast('Payment received — confirming with the server, give it a few seconds.');
          } else {
            setBookings((prev) => prev.map((b) =>
              b.id === data.booking_id ? { ...b, payment_status: 'paid' } : b));
            setToast('Payment confirmed. Slot booked!');
          }
          resolve(true);
        },
        modal: {
          ondismiss: () => {
            setToast('Payment not completed — your slot is held for 10 minutes. Pay from "Your slot" above.');
            resolve(false);
          },
        },
      });
      rzp.on('payment.failed', () => {
        setToast('Payment failed. The slot hold will be released.');
        resolve(false);
      });
      rzp.open();
    });
  }

  async function confirmBooking() {
    const slotTime = confirmSlot;
    const err = bookingError(slotTime);
    if (err) { setToast(err); setConfirmSlot(null); return; }
    if (settings.payments_enabled && settings.payment_method === 'razorpay' && live) {
      setConfirmSlot(null);
      try {
        await payWithRazorpay({
          action: 'create-order',
          name: profile.name.trim(), room: normRoom(profile.room),
          date: selectedDate, slot_time: slotTime,
        });
      } catch (e) { setToast(e.message); }
      return;
    }
    if (settings.payments_enabled && settings.payment_method === 'upi') {
      // Reserve the slot as a 10-minute hold, then show the UPI pay sheet.
      try {
        const hold = await insertBooking({
          date: selectedDate, slot_time: slotTime,
          student_name: profile.name.trim(), room_number: normRoom(profile.room),
          status: 'booked', label: null,
          amount_paise: settings.price_paise, payment_status: 'pending',
        });
        setConfirmSlot(null);
        setPaySheet({ bookingId: hold.id, date: selectedDate, slotTime });
      } catch (e) {
        setConfirmSlot(null);
        setToast(e?.code === '23505' ? 'That slot was just taken.' : 'Could not reserve the slot. Try again.');
      }
      return;
    }
    try {
      await insertBooking({
        date: selectedDate, slot_time: slotTime,
        student_name: profile.name.trim(), room_number: normRoom(profile.room),
        status: 'booked', label: null,
        amount_paise: settings.payments_enabled ? settings.price_paise : 0,
        payment_status: settings.payments_enabled && settings.payment_method === 'razorpay' ? 'paid' : 'free',
      });
      setConfirmSlot(null);
      setToast(`Booked ${fmtTime(slotTime)}–${fmtTime(toMinutes(slotTime) + 30)} ${dateOffset === 0 ? 'today' : 'tomorrow'}. Be there within 5 mins!`);
    } catch (e) {
      setConfirmSlot(null);
      setToast(e?.code === '23505' ? 'That slot was just taken by someone else.' : 'Booking failed. Try again.');
    }
  }

  async function cancelBooking(entry, { force = false } = {}) {
    const minsToStart = (slotDT(entry.date, entry.slot_time) - now) / 60000;
    if (!force && minsToStart < 15) {
      setToast('Too late to cancel — cancellations close 15 minutes before the slot.');
      return;
    }
    try {
      await deleteBooking(entry.id);
      setToast(force ? `Cleared ${entry.student_name || 'blocked slot'} (${fmtTime(entry.slot_time)}).` : 'Your slot is cancelled.');
    } catch { setToast('Could not cancel. Try again.'); }
  }

  async function blockRange({ date, from, to, label }) {
    const fromM = toMinutes(from);
    const toM = toMinutes(to);
    const targets = slots.filter((s) => {
      const m = toMinutes(s);
      return toM > fromM ? m >= fromM && m < toM : m >= fromM || m < toM;
    });
    const taken = targets.filter((s) => visibleBookings.some((b) => b.date === date && b.slot_time === s));
    const free = targets.filter((s) => !taken.includes(s));
    for (const slot_time of free) {
      // Sequential inserts keep the unique (date, slot_time) guard meaningful.
      await insertBooking({ date, slot_time, student_name: null, room_number: null, status: 'blocked', label: label || 'Blocked' });
    }
    setToast(
      `Blocked ${free.length} slot${free.length === 1 ? '' : 's'}${taken.length ? ` — skipped ${taken.length} already booked/blocked` : ''}.`
    );
  }

  async function saveSettings(next) {
    setSettings(next);
    if (live) {
      const { error } = await supabase.from('settings').upsert({ id: 1, ...next });
      if (error) { setToast('Could not save settings to Supabase.'); return; }
    }
    setToast('Settings saved.');
  }

  async function toggleBan(room) {
    const r = normRoom(room);
    if (!r) return;
    const banned = blockedRooms.map(normRoom).includes(r);
    setBlockedRooms((prev) => banned ? prev.filter((x) => normRoom(x) !== r) : [...prev, r]);
    if (live) {
      if (banned) await supabase.from('blocked_rooms').delete().eq('room_number', r);
      else await supabase.from('blocked_rooms').insert({ room_number: r });
    }
    setToast(banned ? `Room ${r} unblocked.` : `Room ${r} blocked from booking.`);
  }

  async function authProfile(action, { name = '', room = '', phone = '', pin }) {
    // Returns an error message, or null on success (and logs the student in).
    if (live) {
      const { data, error } = await supabase.functions.invoke('profile-auth', {
        body: { action, name, room, phone, pin },
      });
      if (error || data?.error) {
        let message = data?.error;
        if (!message && error?.context) {
          try { message = (await error.context.json())?.error; } catch { /* generic below */ }
        }
        return message || 'Login service unavailable. Try again in a bit.';
      }
      saveProfile({ name: data.name, room: data.room, phone: data.phone || phone });
      return null;
    }
    // Demo mode: accounts live in this browser only.
    const accounts = load('tt-accounts', {});
    const hashOf = async (n, r) => {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${n.toLowerCase()}|${r}|${pin}`));
      return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
    };
    if (action === 'register') {
      const key = `${name.toLowerCase()}|${room}`;
      if (accounts[key] || Object.values(accounts).some((a) => a.phone === phone)) {
        return 'This profile or phone number already exists. Login with your PIN instead.';
      }
      accounts[key] = { name, room, phone, hash: await hashOf(name, room) };
      save('tt-accounts', accounts);
      saveProfile({ name, room, phone });
      return null;
    }
    const found = phone
      ? Object.values(accounts).find((a) => a.phone === phone)
      : accounts[`${name.toLowerCase()}|${room}`];
    if (!found) {
      return phone
        ? 'No profile found for this phone number. Create one first.'
        : 'No profile found for this name + room. Create one first.';
    }
    if (found.hash !== await hashOf(found.name, found.room)) return 'Wrong PIN. Try again.';
    saveProfile({ name: found.name, room: found.room, phone: found.phone });
    return null;
  }

  function logoutProfile() {
    setProfile(null);
    try { localStorage.removeItem('tt-profile'); } catch { /* ignore */ }
    setShowProfile(false);
    setToast('Logged out. Login anytime with your name, room and PIN.');
  }

  function saveProfile(next) {
    setProfile(next);
    save('tt-profile', next);
    setShowProfile(false);
    if (pendingSlot.current) {
      const slot = pendingSlot.current;
      pendingSlot.current = null;
      // Re-check rules with the fresh profile before opening confirm.
      setTimeout(() => {
        if (blockedRooms.map(normRoom).includes(normRoom(next.room))) {
          setToast(`Room ${normRoom(next.room)} is blocked by admin.`);
        } else {
          setConfirmSlot(slot);
        }
      }, 50);
    }
  }

  /* --------------------------------- render -------------------------------- */
  const visibleSlots = slots.filter((s) => {
    const entry = bySlot.get(s);
    if (filter === 'available') return !entry && slotDT(selectedDate, s) > now;
    if (filter === 'mine') return isMine(entry);
    return true;
  });

  return (
    <div className="mx-auto min-h-dvh w-full max-w-md px-4 pb-28 pt-[max(1rem,env(safe-area-inset-top))]">
      {/* Header */}
      <header className="flex items-center gap-3">
        <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-500 text-black">
          <PaddleIcon />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-bold leading-tight">Hostel TT</h1>
          <p className="text-xs text-zinc-400">Table booking · 30-min slots</p>
        </div>
        <IconButton label="Hostel rules" onClick={() => setShowRules(true)}><CircleHelp size={20} /></IconButton>
        <IconButton label="Your profile" onClick={() => setShowProfile(true)}><User size={20} /></IconButton>
        <IconButton
          label={admin ? 'Admin panel' : 'Admin mode'}
          active={admin}
          onClick={() => (admin ? setShowAdmin(true) : setShowPin(true))}
        >
          <Shield size={20} />
        </IconButton>
      </header>

      {/* Live banner */}
      <section className="mt-4 rounded-3xl border border-amber-500/25 bg-gradient-to-br from-amber-500/15 via-panel to-panel p-4">
        <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-widest text-amber-400">
          <span className="pulse-dot h-2 w-2 rounded-full bg-amber-400" />
          {currentSlot ? 'Currently playing' : 'Table status'}
          <span className="ml-auto flex items-center gap-1 normal-case tracking-normal text-zinc-400">
            {live ? <Wifi size={13} /> : <WifiOff size={13} />}
            {live ? 'Live for everyone' : connecting ? 'Connecting…' : 'Demo mode'}
          </span>
        </div>
        {currentSlot ? (
          <div className="mt-2 flex items-end justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-xl font-bold">
                {currentEntry?.status === 'booked'
                  ? `${currentEntry.student_name} · Room ${currentEntry.room_number}`
                  : currentEntry?.status === 'blocked'
                    ? currentEntry.label || 'Blocked'
                    : 'Table is free'}
              </p>
              <p className="mt-0.5 text-sm text-zinc-400">
                {fmtTime(currentSlot)} – {fmtTime(toMinutes(currentSlot) + 30)}
                {!currentEntry && nextBooking
                  ? ` · Next: ${nextBooking.student_name} at ${fmtTime(nextBooking.slot_time)}`
                  : ''}
              </p>
            </div>
            <div className="shrink-0 rounded-2xl border border-line bg-black/40 px-3 py-2 text-center">
              <div className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                <Timer size={11} /> Left
              </div>
              <div className="font-mono text-lg font-bold tabular-nums text-amber-400">{countdownLabel}</div>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-base font-semibold">
            Table closed now
            <span className="block text-sm font-normal text-zinc-400">
              {overnight
                ? `Open 12:00 AM – ${fmtTime(settings.close_time)} and ${fmtTime(settings.open_time)} – 12:00 AM · closed ${fmtTime(settings.close_time)} – ${fmtTime(settings.open_time)}`
                : `Open ${fmtTime(settings.open_time)} – ${fmtTime(settings.close_time)}`} · book ahead below.
            </span>
          </p>
        )}
        {!live && !connecting && (
          <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
            Demo mode: bookings live on this device only, with sample slots. Add Supabase keys to make it shared &amp; real-time.
          </p>
        )}
      </section>

      {/* Profile strip */}
      {profile ? (
        <button
          onClick={() => setShowProfile(true)}
          className="mt-3 flex w-full items-center gap-2 rounded-2xl border border-line bg-panel px-4 py-3 text-left active:bg-zinc-900"
        >
          <DoorOpen size={17} className="text-amber-400" />
          <span className="flex-1 text-sm">
            Logged in as <b>{profile.name}</b> · Room <b>{normRoom(profile.room)}</b>
          </span>
          <ChevronRight size={16} className="text-zinc-500" />
        </button>
      ) : (
        <button
          onClick={() => setShowProfile(true)}
          className="mt-3 w-full rounded-2xl bg-amber-500 px-4 py-3.5 text-sm font-bold text-black active:bg-amber-400"
        >
          Login / create profile to book
        </button>
      )}

      {/* My bookings */}
      {myBookings.length > 0 && (
        <section className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-amber-400">
            <Crown size={13} /> Your slot{myBookings.length > 1 ? 's' : ''}
          </p>
          {myBookings.map((b) => (
            <div key={b.id} className="mt-2 flex items-center gap-2 text-sm">
              <span className="flex-1">
                <b>{b.date === todayKey ? 'Today' : 'Tomorrow'} · {fmtTime(b.slot_time)}–{fmtTime(toMinutes(b.slot_time) + 30)}</b>
                {b.payment_status === 'paid' && <span className="ml-2 text-xs font-semibold text-emerald-400">✓ Paid {fmtPrice(b.amount_paise || settings.price_paise)}</span>}
                {b.payment_status === 'pending' && <span className="ml-2 text-xs font-semibold text-amber-300">Payment pending</span>}
                {b.payment_status === 'claimed' && <span className="ml-2 text-xs font-semibold text-sky-300">Payment claimed — verifying</span>}
              </span>
              {b.payment_status === 'pending' && (
                <button
                  onClick={async () => {
                    if (settings.payment_method === 'upi') {
                      setPaySheet({ bookingId: b.id, date: b.date, slotTime: b.slot_time });
                    } else if (live) {
                      try { await payWithRazorpay({ action: 'create-order', booking_id: b.id }); }
                      catch (e) { setToast(e.message); }
                    }
                  }}
                  className="rounded-full bg-amber-500 px-3 py-1.5 text-xs font-bold text-black active:bg-amber-400"
                >
                  Pay {fmtPrice(settings.price_paise)}
                </button>
              )}
              <button
                onClick={() => cancelBooking(b)}
                className="rounded-full border border-red-500/40 px-3 py-1.5 text-xs font-semibold text-red-300 active:bg-red-500/10"
              >
                Cancel
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Date tabs */}
      <div className="mt-5 grid grid-cols-2 gap-1 rounded-2xl border border-line bg-panel p-1">
        {[0, 1].map((offset) => {
          const d = addDays(now, offset);
          const active = dateOffset === offset;
          return (
            <button
              key={offset}
              onClick={() => setDateOffset(offset)}
              className={`rounded-xl px-3 py-2.5 text-sm font-semibold transition ${active ? 'bg-amber-500 text-black' : 'text-zinc-400 active:bg-zinc-900'}`}
            >
              {offset === 0 ? 'Today' : 'Tomorrow'}
              <span className={`block text-[11px] font-medium ${active ? 'text-black/60' : 'text-zinc-500'}`}>
                {d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}
              </span>
            </button>
          );
        })}
      </div>

      {/* Filters + summary */}
      <div className="mt-4 flex items-center gap-2">
        {[['all', 'All'], ['available', 'Available'], ['mine', 'Mine']].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setFilter(key)}
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold ${filter === key ? 'border-amber-500 bg-amber-500/15 text-amber-300' : 'border-line text-zinc-400 active:bg-zinc-900'}`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-xs text-zinc-500">{freeCount} free · {bookedCount} booked</span>
      </div>

      {/* Slot grid */}
      <main className="mt-3 grid grid-cols-2 gap-2.5">
        {visibleSlots.map((slotTime, slotIdx) => {
          const entry = bySlot.get(slotTime);
          const started = slotDT(selectedDate, slotTime) <= now;
          const ended = slotDT(selectedDate, slotTime).getTime() + 30 * 60000 <= now.getTime();
          const mine = isMine(entry);
          const isCurrent = selectedDate === sessionDate && slotTime === currentSlot;
          const showClosedDivider = overnight && filter === 'all' && slotIdx > 0 &&
            toMinutes(visibleSlots[slotIdx - 1]) < toMinutes(settings.close_time) &&
            toMinutes(slotTime) >= toMinutes(settings.open_time);
          return (
            <Fragment key={slotTime}>
            {showClosedDivider && (
              <div className="col-span-2 flex items-center gap-3 py-1 text-[11px] font-semibold uppercase tracking-widest text-zinc-600">
                <span className="h-px flex-1 bg-line" />
                Closed {fmtTime(settings.close_time)} – {fmtTime(settings.open_time)}
                <span className="h-px flex-1 bg-line" />
              </div>
            )}
            <div
              key={slotTime}
              role={!entry && !started ? 'button' : undefined}
              onClick={() => tapSlot(slotTime)}
              className={[
                'min-h-[104px] rounded-2xl border p-3 text-left transition',
                mine
                  ? 'border-amber-500/70 bg-amber-500/10'
                  : entry?.status === 'blocked'
                    ? 'slot-blocked border-line bg-panel'
                    : entry
                      ? 'border-line bg-panel'
                      : ended
                        ? 'border-line/60 bg-panel/50 opacity-45'
                        : 'cursor-pointer border-line bg-panel active:border-amber-500/60 active:bg-zinc-900',
                isCurrent ? 'ring-1 ring-amber-400/70' : '',
              ].join(' ')}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[15px] font-bold leading-tight">{fmtTime(slotTime)}</p>
                  <p className="text-[11px] text-zinc-500">to {fmtTime(toMinutes(slotTime) + 30)}</p>
                </div>
                {isCurrent && (
                  <span className="rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-bold text-black">NOW</span>
                )}
              </div>

              <div className="mt-2.5 text-[13px]">
                {mine ? (
                  <>
                    <p className="flex items-center gap-1 font-semibold text-amber-300"><Check size={14} /> Your slot</p>
                    {entry.payment_status === 'paid' && <p className="mt-0.5 text-xs font-medium text-emerald-400">✓ Paid {fmtPrice(entry.amount_paise || settings.price_paise)}</p>}
                    {entry.payment_status === 'pending' && <p className="mt-0.5 text-xs font-medium text-amber-300">Payment pending — held 10 mins</p>}
                    {entry.payment_status === 'claimed' && <p className="mt-0.5 text-xs font-medium text-sky-300">Payment claimed — admin verifying</p>}
                    <button
                      onClick={(e) => { e.stopPropagation(); cancelBooking(entry); }}
                      className="mt-2 rounded-full border border-red-500/40 px-3 py-1 text-xs font-semibold text-red-300 active:bg-red-500/10"
                    >
                      Cancel
                    </button>
                  </>
                ) : entry?.status === 'blocked' ? (
                  <>
                    <p className="flex items-center gap-1.5 font-medium text-zinc-300"><Wrench size={14} /> {entry.label || 'Blocked'}</p>
                    {admin && (
                      <AdminMiniButton onClick={() => cancelBooking(entry, { force: true })}>Unblock</AdminMiniButton>
                    )}
                  </>
                ) : entry ? (
                  <>
                    <p className="flex items-center gap-1.5 truncate font-medium text-zinc-300">
                      <Lock size={13} className="shrink-0 text-zinc-500" />
                      <span className="truncate">{entry.student_name}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-zinc-500">
                      Room {entry.room_number}
                      {entry.payment_status === 'paid' && <span className="ml-1.5 font-medium text-emerald-400">✓ Paid</span>}
                      {entry.payment_status === 'pending' && <span className="ml-1.5 font-medium text-amber-300">Paying…</span>}
                      {entry.payment_status === 'claimed' && <span className="ml-1.5 font-medium text-sky-300">Claimed</span>}
                    </p>
                    {admin && (
                      <AdminMiniButton danger onClick={() => cancelBooking(entry, { force: true })}>Force-clear</AdminMiniButton>
                    )}
                  </>
                ) : ended ? (
                  <p className="flex items-center gap-1.5 text-zinc-500"><Clock size={14} /> Past</p>
                ) : isCurrent ? (
                  <p className="flex items-center gap-1.5 font-medium text-emerald-400">
                    <span className="pulse-dot h-2 w-2 rounded-full bg-emerald-400" /> Free now
                  </p>
                ) : (
                  <p className="flex items-center gap-1.5 font-medium text-emerald-400">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" /> Available
                  </p>
                )}
              </div>
            </div>
            </Fragment>
          );
        })}
        {visibleSlots.length === 0 && (
          <p className="col-span-2 rounded-2xl border border-line bg-panel p-6 text-center text-sm text-zinc-400">
            {filter === 'mine' ? 'No slots booked by you on this day.' : 'No slots match this filter.'}
          </p>
        )}
      </main>

      <footer className="mt-6 flex items-start gap-2 text-xs leading-relaxed text-zinc-500">
        <CalendarDays size={15} className="mt-0.5 shrink-0" />
        <p>
          {settings.payments_enabled ? `${fmtPrice(settings.price_paise)} per 30-minute slot, paid online. ` : ''}Max {settings.max_slots_per_day} slot{settings.max_slots_per_day > 1 ? 's' : ''} per student per day, no back-to-back.
          Cancel up to 15 mins before. 5-minute no-show = admin can clear your slot.
          {' '}Tip: browser menu → <b className="text-zinc-300">Add to Home Screen</b> to install as an app.
        </p>
      </footer>

      {/* ------------------------------- modals ------------------------------- */}
      {showProfile && (
        <ProfileSheet
          profile={profile}
          onClose={() => { setShowProfile(false); pendingSlot.current = null; }}
          onAuth={authProfile}
          onLogout={logoutProfile}
        />
      )}
      {showRules && <RulesSheet settings={settings} onClose={() => setShowRules(false)} />}
      {showPin && (
        <PinSheet
          onClose={() => setShowPin(false)}
          onUnlock={() => { setAdmin(true); setShowPin(false); setShowAdmin(true); setToast('Admin mode on.'); }}
        />
      )}
      {showAdmin && admin && (
        <AdminSheet
          bookings={visibleBookings}
          settings={settings}
          blockedRooms={blockedRooms}
          todayKey={todayKey}
          selectedDate={selectedDate}
          dateOffset={dateOffset}
          onClose={() => setShowAdmin(false)}
          onSaveSettings={saveSettings}
          onBlockRange={blockRange}
          onToggleBan={toggleBan}
          onVerifyPayment={async (b) => {
            try {
              await updateBooking(b.id, { payment_status: 'paid', paid_at: new Date().toISOString() });
              setToast(`Marked paid: ${b.student_name} · Room ${b.room_number}.`);
            } catch { setToast('Could not mark paid. Try again.'); }
          }}
          onRejectPayment={async (b) => {
            try {
              await deleteBooking(b.id);
              setToast(`Rejected and cleared: ${b.student_name} · Room ${b.room_number}.`);
            } catch { setToast('Could not clear that booking. Try again.'); }
          }}
          onExitAdmin={() => { setAdmin(false); setShowAdmin(false); setToast('Admin mode off.'); }}
        />
      )}
      {confirmSlot && profile && (
        <Sheet onClose={() => setConfirmSlot(null)} title="Confirm booking">
          <div className="rounded-2xl border border-line bg-black/40 p-4 text-center">
            <p className="text-sm text-zinc-400">{dateOffset === 0 ? 'Today' : 'Tomorrow'} · {selectedDate}</p>
            <p className="mt-1 text-2xl font-bold">{fmtTime(confirmSlot)} – {fmtTime(toMinutes(confirmSlot) + 30)}</p>
            <p className="mt-1 text-sm text-zinc-400">{profile.name} · Room {normRoom(profile.room)}</p>
          </div>
          {settings.payments_enabled && (
            <p className="mt-3 flex items-center justify-between rounded-2xl border border-line bg-black/30 px-4 py-3 text-sm">
              <span className="text-zinc-400">Slot fee (30 mins)</span>
              <b className="text-amber-400">{fmtPrice(settings.price_paise)}</b>
            </p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-zinc-500">
            Be at the table within 5 minutes of the start or admin can clear the slot.
            You can cancel up to 15 minutes before it starts.
            {settings.payments_enabled
              ? settings.payment_method === 'upi'
                ? ' Your slot is held for 10 minutes while you pay by UPI.'
                : ' Payment is verified automatically; the slot is held for 10 minutes while you pay.'
              : ''}
          </p>
          <button
            onClick={confirmBooking}
            className="mt-4 w-full rounded-2xl bg-amber-500 py-3.5 font-bold text-black active:bg-amber-400"
          >
            {settings.payments_enabled
              ? settings.payment_method === 'upi'
                ? `Hold slot & pay ${fmtPrice(settings.price_paise)}`
                : `Pay ${fmtPrice(settings.price_paise)} & book`
              : 'Book this slot'}
          </button>
          <button onClick={() => setConfirmSlot(null)} className="mt-2 w-full py-2 text-sm font-medium text-zinc-400">
            Not now
          </button>
        </Sheet>
      )}

      {paySheet && (
        <UpiPaySheet
          settings={settings}
          profile={profile}
          paySheet={paySheet}
          onClose={() => {
            setPaySheet(null);
            setToast('Slot held for 10 minutes — pay from "Your slot" above before it expires.');
          }}
          onPaid={async (utr) => {
            try {
              await updateBooking(paySheet.bookingId, {
                payment_status: 'claimed',
                payment_ref: utr || null,
              });
              setPaySheet(null);
              setToast('Payment claimed! Admin will verify and mark it paid.');
            } catch { setToast('Could not save your payment claim. Try again.'); }
          }}
        />
      )}

      {toast && (
        <div className="fade-in fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-md rounded-2xl border border-line bg-zinc-900 px-4 py-3 text-center text-sm font-medium shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

/* -------------------------------- components -------------------------------- */

function PaddleIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="42" cy="40" r="27" fill="currentColor" opacity="0.9" />
      <rect x="55" y="56" width="11" height="32" rx="5.5" transform="rotate(-38 60 72)" fill="currentColor" />
      <circle cx="76" cy="24" r="10" fill="#0a0a0b" />
    </svg>
  );
}

function IconButton({ label, onClick, active, children }) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`grid h-10 w-10 shrink-0 place-items-center rounded-full border ${active ? 'border-amber-500 bg-amber-500/15 text-amber-300' : 'border-line bg-panel text-zinc-300 active:bg-zinc-900'}`}
    >
      {children}
    </button>
  );
}

function AdminMiniButton({ children, onClick, danger }) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`mt-2 rounded-full border px-3 py-1 text-xs font-semibold ${danger ? 'border-red-500/40 text-red-300 active:bg-red-500/10' : 'border-amber-500/40 text-amber-300 active:bg-amber-500/10'}`}
    >
      {children}
    </button>
  );
}

function Sheet({ title, onClose, children }) {
  return (
    <div className="fade-in fixed inset-0 z-40 flex items-end justify-center bg-black/70 sm:items-center" onClick={onClose}>
      <div
        className="sheet-up max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-panel p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full border border-line text-zinc-300 active:bg-zinc-900">
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const inputCls = 'w-full rounded-2xl border border-line bg-black/40 px-4 py-3 text-[15px] outline-none placeholder:text-zinc-600 focus:border-amber-500/70';

function ProfileSheet({ profile, onClose, onAuth, onLogout }) {
  const [mode, setMode] = useState('login'); // login | create
  const [loginWith, setLoginWith] = useState('phone'); // phone | name
  const [name, setName] = useState('');
  const [room, setRoom] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const cleanPhone = phone.replace(/[^0-9]/g, '').replace(/^91(?=\d{10}$)/, '');

  async function submit() {
    if (mode === 'create') {
      if (name.trim().length < 2) { setError('Enter your name.'); return; }
      if (!isValidRoom(room)) { setError(INVALID_ROOM_MSG); return; }
      if (!/^[6-9]\d{9}$/.test(cleanPhone)) { setError('Enter a valid 10-digit phone number.'); return; }
    } else if (loginWith === 'phone') {
      if (!/^[6-9]\d{9}$/.test(cleanPhone)) { setError('Enter a valid 10-digit phone number.'); return; }
    } else {
      if (name.trim().length < 2) { setError('Enter your name.'); return; }
      if (!isValidRoom(room)) { setError(INVALID_ROOM_MSG); return; }
    }
    if (!/^\d{4}$/.test(pin)) { setError('PIN must be exactly 4 digits.'); return; }
    setError('');
    setBusy(true);
    const err = await onAuth(mode === 'create' ? 'register' : 'login', {
      name: name.trim(),
      room: room.trim(),
      phone: mode === 'create' || loginWith === 'phone' ? cleanPhone : '',
      pin,
    });
    setBusy(false);
    if (err) setError(err);
  }

  if (profile) {
    return (
      <Sheet title="Your profile" onClose={onClose}>
        <div className="rounded-2xl border border-line bg-black/30 p-4 text-center">
          <p className="text-lg font-bold">{profile.name}</p>
          <p className="mt-0.5 text-sm text-zinc-400">
            Room {normRoom(profile.room)}{profile.phone ? ` · ${profile.phone}` : ''}
          </p>
          <p className="mt-2 text-xs text-emerald-400">✓ Logged in — stays saved in this browser</p>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-zinc-500">
          Next time you open the site on this browser you will already be logged in.
          On a new phone, fast-login with your phone number + 4-digit PIN.
        </p>
        <button
          onClick={onLogout}
          className="mt-4 w-full rounded-2xl border border-red-500/40 py-3 font-bold text-red-300 active:bg-red-500/10"
        >
          Logout
        </button>
      </Sheet>
    );
  }

  const tabCls = (active) =>
    `flex-1 rounded-xl py-2.5 text-sm font-bold ${active ? 'bg-amber-500 text-black' : 'text-zinc-400'}`;

  return (
    <Sheet title="Student login" onClose={onClose}>
      <div className="flex rounded-2xl border border-line bg-black/40 p-1">
        <button className={tabCls(mode === 'login')} onClick={() => { setMode('login'); setError(''); }}>Login</button>
        <button className={tabCls(mode === 'create')} onClick={() => { setMode('create'); setError(''); }}>Create profile</button>
      </div>

      {mode === 'login' && loginWith === 'phone' && (
        <>
          <p className="mt-3 text-sm text-zinc-400">Fast login — just your phone number and PIN.</p>
          <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Phone number</label>
          <input
            className={`${inputCls} mt-1.5`}
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^0-9]/g, '').slice(0, 10))}
            autoComplete="tel"
            inputMode="numeric"
          />
        </>
      )}

      {(mode === 'create' || (mode === 'login' && loginWith === 'name')) && (
        <>
          {mode === 'create' && (
            <p className="mt-3 text-sm text-zinc-400">
              One-time setup. After this, this browser keeps you logged in, and your
              phone + PIN logs you in fast on any phone.
            </p>
          )}
          <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Name</label>
          <input className={`${inputCls} mt-1.5`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Hostel room number</label>
          <input
            className={`${inputCls} mt-1.5`}
            value={room}
            onChange={(e) => setRoom(e.target.value.replace(/[^0-9]/g, '').slice(0, 3))}
            autoComplete="off"
            inputMode="numeric"
          />
          <p className="mt-1.5 text-xs text-zinc-500">Rooms 101–132 · 201–230 · 301–330</p>
          {mode === 'create' && (
            <>
              <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-zinc-500">Phone number</label>
              <input
                className={`${inputCls} mt-1.5`}
                value={phone}
                onChange={(e) => setPhone(e.target.value.replace(/[^0-9]/g, '').slice(0, 10))}
                autoComplete="tel"
                inputMode="numeric"
              />
              <p className="mt-1.5 text-xs text-zinc-500">For fast login next time. Never shown on slots.</p>
            </>
          )}
        </>
      )}

      <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-zinc-500">4-digit PIN</label>
      <input
        className={`${inputCls} mt-1.5 text-center font-mono text-xl tracking-[0.4em]`}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        value={pin}
        onChange={(e) => setPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
      />
      {error && <p className="mt-3 text-center text-sm font-medium text-red-300">{error}</p>}
      <button
        disabled={busy}
        onClick={submit}
        className="mt-5 w-full rounded-2xl bg-amber-500 py-3.5 font-bold text-black disabled:opacity-40 active:bg-amber-400"
      >
        {busy ? 'Please wait…' : mode === 'create' ? 'Create profile & login' : 'Login'}
      </button>
      {mode === 'login' && (
        <button
          onClick={() => { setLoginWith(loginWith === 'phone' ? 'name' : 'phone'); setError(''); }}
          className="mt-3 w-full text-center text-sm font-semibold text-amber-300"
        >
          {loginWith === 'phone' ? 'Login with name + room instead' : 'Fast login with phone number'}
        </button>
      )}
    </Sheet>
  );
}

function RulesSheet({ settings, onClose }) {
  const rules = [
    ...(settings.payments_enabled
      ? [[`${fmtPrice(settings.price_paise)} per slot`, settings.payment_method === 'upi'
          ? 'Pay by UPI when you book — your slot is held for 10 minutes while you pay, then admin verifies it.'
          : 'Pay online when you book. Payment is verified automatically and your slot is held for 10 minutes while you pay.']]
      : []),
    ['One table, 30-minute slots', `Slots run ${fmtTime(settings.open_time)} – ${fmtTime(settings.close_time)}, today and tomorrow only.`],
    [`Max ${settings.max_slots_per_day} slot${settings.max_slots_per_day > 1 ? 's' : ''} per day`, 'Per student, so everyone gets a turn.'],
    ['No back-to-back slots', 'Leave at least one slot gap between your bookings.'],
    ['5-minute no-show rule', "If you aren't at the table within 5 minutes of your slot starting, admin can clear it for someone else."],
    ['Cancel in time', 'You can cancel up to 15 minutes before your slot. After that, show up or lose it.'],
    ['Repeat no-shows', 'Admin can block a room number from booking.'],
  ];
  return (
    <Sheet title="Hostel rules" onClose={onClose}>
      <ul className="space-y-3">
        {rules.map(([title, body]) => (
          <li key={title} className="rounded-2xl border border-line bg-black/30 p-3.5">
            <p className="text-sm font-bold">{title}</p>
            <p className="mt-0.5 text-sm text-zinc-400">{body}</p>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function PinSheet({ onClose, onUnlock }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  function submit() {
    if (pin === ADMIN_PIN) onUnlock();
    else { setError('Wrong PIN.'); setPin(''); }
  }
  return (
    <Sheet title="Admin mode" onClose={onClose}>
      <p className="text-sm text-zinc-400">Enter the admin PIN to clear no-shows, block slots and change settings.</p>
      <input
        className={`${inputCls} mt-4 text-center font-mono text-xl tracking-[0.4em]`}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        placeholder="••••"
        value={pin}
        onChange={(e) => { setPin(e.target.value); setError(''); }}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
      />
      {error && <p className="mt-2 text-center text-sm text-red-300">{error}</p>}
      <button onClick={submit} className="mt-4 w-full rounded-2xl bg-amber-500 py-3.5 font-bold text-black active:bg-amber-400">
        Unlock admin
      </button>
    </Sheet>
  );
}

function UpiPaySheet({ settings, profile, paySheet, onClose, onPaid }) {
  const [utr, setUtr] = useState('');
  const [copied, setCopied] = useState(false);
  const amount = (settings.price_paise / 100).toFixed(2);
  const note = `TT ${paySheet.date} ${fmtTime(paySheet.slotTime)} Room ${normRoom(profile?.room)}`;
  const upiUrl =
    `upi://pay?pa=${encodeURIComponent(settings.upi_id)}` +
    `&pn=${encodeURIComponent(settings.payee_name || 'Hostel TT')}` +
    `&am=${amount}&cu=INR&tn=${encodeURIComponent(note)}`;
  return (
    <Sheet title={`Pay ${fmtPrice(settings.price_paise)} by UPI`} onClose={onClose}>
      <p className="text-center text-sm text-zinc-400">
        {paySheet.date} · {fmtTime(paySheet.slotTime)}–{fmtTime(toMinutes(paySheet.slotTime) + 30)}
        {' '}· slot held for 10 minutes
      </p>
      <div className="mx-auto mt-4 w-fit rounded-3xl bg-white p-4">
        <QRCode value={upiUrl} size={196} />
      </div>
      <p className="mt-3 text-center text-sm">
        <span className="text-zinc-400">Pay to </span>
        <b>{settings.upi_id}</b>
        <button
          onClick={() => {
            navigator.clipboard?.writeText(settings.upi_id).catch(() => {});
            setCopied(true);
          }}
          className="ml-2 rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-zinc-300 active:bg-zinc-900"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </p>
      <a
        href={upiUrl}
        className="mt-4 block w-full rounded-2xl bg-amber-500 py-3.5 text-center font-bold text-black active:bg-amber-400"
      >
        Pay {fmtPrice(settings.price_paise)} in UPI app
      </a>
      <p className="mt-2 text-center text-xs text-zinc-500">
        Opens GPay / PhonePe / Paytm with amount &amp; note filled. Or scan the QR from another phone.
      </p>
      <label className="mt-4 block text-xs font-semibold uppercase tracking-wider text-zinc-500">
        UTR / reference no. (optional, helps admin verify)
      </label>
      <input
        className={`${inputCls} mt-1.5`}
        value={utr}
        onChange={(e) => setUtr(e.target.value.trim())}
        placeholder="e.g. 512345678901"
        inputMode="numeric"
        autoComplete="off"
      />
      <button
        onClick={() => onPaid(utr)}
        className="mt-4 w-full rounded-2xl border border-emerald-500/50 py-3.5 font-bold text-emerald-300 active:bg-emerald-500/10"
      >
        I&apos;ve paid — confirm my slot
      </button>
      <button onClick={onClose} className="mt-2 w-full py-2 text-sm font-medium text-zinc-400">
        Pay later (within 10 mins)
      </button>
    </Sheet>
  );
}

function AdminSheet({ bookings, settings, blockedRooms, todayKey, selectedDate, dateOffset, onClose, onSaveSettings, onBlockRange, onToggleBan, onVerifyPayment, onRejectPayment, onExitAdmin }) {
  const [maxSlots, setMaxSlots] = useState(settings.max_slots_per_day);
  const [priceRupees, setPriceRupees] = useState(String((settings.price_paise ?? 100) / 100));
  const [paymentsEnabled, setPaymentsEnabled] = useState(Boolean(settings.payments_enabled));
  const [paymentMethod, setPaymentMethod] = useState(settings.payment_method || 'upi');
  const [upiId, setUpiId] = useState(settings.upi_id || '');
  const [payeeName, setPayeeName] = useState(settings.payee_name || 'Hostel TT');
  const [openTime, setOpenTime] = useState(settings.open_time);
  const [closeTime, setCloseTime] = useState(settings.close_time);
  const [blockFrom, setBlockFrom] = useState('16:00');
  const [blockTo, setBlockTo] = useState('17:00');
  const [blockLabel, setBlockLabel] = useState('Maintenance');
  const [banRoom, setBanRoom] = useState('');
  const [busy, setBusy] = useState(false);
  const [settingsError, setSettingsError] = useState('');
  const [students, setStudents] = useState(null);
  const [studentsError, setStudentsError] = useState('');
  const [resetFor, setResetFor] = useState(null);
  const [newPin, setNewPin] = useState('');
  const [resetMsg, setResetMsg] = useState('');

  useEffect(() => {
    (async () => {
      if (!isSupabaseConfigured) {
        const accounts = load('tt-accounts', {});
        setStudents(Object.values(accounts).map((a) => ({
          id: `${a.name}|${a.room}`, name: a.name, room_number: a.room, phone: a.phone,
        })));
        return;
      }
      const { data, error } = await supabase.functions.invoke('profile-auth', {
        body: { action: 'admin_list', admin_pin: ADMIN_PIN },
      });
      if (error || data?.error) {
        let message = data?.error;
        if (!message && error?.context) {
          try { message = (await error.context.json())?.error; } catch { /* generic */ }
        }
        setStudentsError(message || 'Could not load registered students.');
        return;
      }
      setStudents(data.students || []);
    })();
  }, []);

  async function resetStudentPin(student) {
    if (!/^\d{4}$/.test(newPin)) { setResetMsg('New PIN must be exactly 4 digits.'); return; }
    if (!isSupabaseConfigured) {
      const accounts = load('tt-accounts', {});
      const key = `${student.name.toLowerCase()}|${student.room_number}`;
      if (accounts[key]) {
        const digest = await crypto.subtle.digest('SHA-256',
          new TextEncoder().encode(`${key}|${newPin}`));
        accounts[key].hash = [...new Uint8Array(digest)]
          .map((b) => b.toString(16).padStart(2, '0')).join('');
        save('tt-accounts', accounts);
      }
      setResetMsg(`PIN reset for ${student.name}. Tell them the new PIN.`);
      setResetFor(null); setNewPin('');
      return;
    }
    const { data, error } = await supabase.functions.invoke('profile-auth', {
      body: { action: 'admin_reset_pin', admin_pin: ADMIN_PIN, user_id: student.id, new_pin: newPin },
    });
    if (error || data?.error) {
      let message = data?.error;
      if (!message && error?.context) {
        try { message = (await error.context.json())?.error; } catch { /* generic */ }
      }
      setResetMsg(message || 'Could not reset PIN.');
      return;
    }
    setResetMsg(`PIN reset for ${student.name}. Tell them the new PIN.`);
    setResetFor(null); setNewPin('');
  }

  const todayBooked = bookings.filter((b) => b.date === todayKey && b.status === 'booked').length;
  const tomorrowBooked = bookings.filter((b) => b.date !== todayKey && b.status === 'booked').length;
  const blockedCount = bookings.filter((b) => b.status === 'blocked').length;
  const collectedToday = bookings
    .filter((b) => b.payment_status === 'paid' && b.paid_at &&
      dateKey(new Date(b.paid_at)) === todayKey)
    .reduce((sum, b) => sum + (b.amount_paise || 0), 0);
  const pendingPayments = bookings.filter((b) => b.payment_status === 'pending');
  const claimedPayments = bookings
    .filter((b) => b.payment_status === 'claimed')
    .sort((a, b) => slotDT(a.date, a.slot_time) - slotDT(b.date, b.slot_time));

  return (
    <Sheet title="Admin dashboard" onClose={onClose}>
      <div className="grid grid-cols-3 gap-2 text-center">
        {[[todayBooked, 'Booked today'], [tomorrowBooked, 'Booked tomorrow'], [blockedCount, 'Blocked slots']].map(([n, label]) => (
          <div key={label} className="rounded-2xl border border-line bg-black/30 p-3">
            <p className="text-xl font-bold text-amber-400">{n}</p>
            <p className="text-[11px] text-zinc-500">{label}</p>
          </div>
        ))}
      </div>
      <p className="mt-3 text-xs leading-relaxed text-zinc-500">
        Force-clear a no-show or unblock a slot with the buttons on its card in the grid.
      </p>
      <div className="mt-3 flex items-center justify-between rounded-2xl border border-line bg-black/30 p-3.5 text-sm">
        <span>Collected today</span>
        <b className="text-emerald-400">{fmtPrice(collectedToday)}</b>
      </div>
      {pendingPayments.length > 0 && (
        <p className="mt-2 text-xs text-amber-300">
          {pendingPayments.length} payment{pendingPayments.length > 1 ? 's' : ''} in progress (holds expire in 10 mins):{' '}
          {pendingPayments.map((b) => `${b.student_name} · Room ${b.room_number} · ${fmtTime(b.slot_time)}`).join(', ')}
        </p>
      )}

      <h3 className="mt-6 text-sm font-bold uppercase tracking-wider text-zinc-400">
        Registered students{students ? ` (${students.length})` : ''}
      </h3>
      {studentsError && <p className="mt-2 text-sm text-red-300">{studentsError}</p>}
      {!students && !studentsError && <p className="mt-2 text-sm text-zinc-500">Loading…</p>}
      {students && students.length === 0 && (
        <p className="mt-2 text-sm text-zinc-500">No students registered yet.</p>
      )}
      {students && students.length > 0 && (
        <ul className="mt-3 space-y-2">
          {students.map((st) => (
            <li key={st.id} className="rounded-2xl border border-line bg-black/30 p-3.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <b>{st.name} · Room {st.room_number}</b>
                <button
                  onClick={() => { setResetFor(resetFor === st.id ? null : st.id); setNewPin(''); setResetMsg(''); }}
                  className="shrink-0 rounded-lg border border-amber-500/50 px-2.5 py-1 text-xs font-bold text-amber-300 active:bg-amber-500/10"
                >
                  Reset PIN
                </button>
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {st.phone || 'no phone'}
                {st.created_at ? ` · joined ${new Date(st.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : ''}
              </p>
              {resetFor === st.id && (
                <div className="mt-2.5 flex gap-2">
                  <input
                    className="w-28 rounded-xl border border-line bg-black/40 px-3 py-2 text-center font-mono tracking-[0.3em] outline-none focus:border-amber-500/70"
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 4))}
                  />
                  <button
                    onClick={() => resetStudentPin(st)}
                    className="flex-1 rounded-xl bg-amber-500 py-2 text-sm font-bold text-black active:bg-amber-400"
                  >
                    Set new PIN
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {resetMsg && <p className="mt-2 text-sm text-emerald-300">{resetMsg}</p>}
      <p className="mt-2 text-xs text-zinc-500">
        Student PINs are stored scrambled and can never be viewed — reset is the way
        to help someone who forgot theirs.
      </p>

      {claimedPayments.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-bold uppercase tracking-wider text-zinc-400">
            Verify UPI payments ({claimedPayments.length})
          </h3>
          <p className="mt-1 text-xs text-zinc-500">Match each claim against your UPI app notifications, then mark paid.</p>
          <ul className="mt-3 space-y-2">
            {claimedPayments.map((b) => (
              <li key={b.id} className="rounded-2xl border border-sky-500/30 bg-sky-500/5 p-3.5 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <b>{b.student_name} · Room {b.room_number}</b>
                  <span className="font-bold text-amber-400">{fmtPrice(b.amount_paise || settings.price_paise)}</span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-400">
                  {b.date === todayKey ? 'Today' : b.date} · {fmtTime(b.slot_time)}
                  {b.payment_ref ? ` · UTR ${b.payment_ref}` : ' · no UTR given'}
                </p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={() => onVerifyPayment(b)}
                    className="flex-1 rounded-xl bg-emerald-500 py-2 text-sm font-bold text-black active:bg-emerald-400"
                  >
                    ✓ Mark paid
                  </button>
                  <button
                    onClick={() => onRejectPayment(b)}
                    className="flex-1 rounded-xl border border-red-500/40 py-2 text-sm font-semibold text-red-300 active:bg-red-500/10"
                  >
                    Not received — clear
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="mt-6 text-sm font-bold uppercase tracking-wider text-zinc-400">Booking settings</h3>
      <div className="mt-3 flex items-center justify-between rounded-2xl border border-line bg-black/30 p-3.5">
        <span className="text-sm">Max slots per student per day</span>
        <div className="flex gap-1">
          {[1, 2].map((n) => (
            <button
              key={n}
              onClick={() => setMaxSlots(n)}
              className={`h-9 w-10 rounded-xl text-sm font-bold ${maxSlots === n ? 'bg-amber-500 text-black' : 'border border-line text-zinc-400'}`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <label className="rounded-2xl border border-line bg-black/30 p-3 text-xs text-zinc-500">
          Opens
          <input type="time" step="1800" value={openTime} onChange={(e) => setOpenTime(e.target.value)} className="mt-1 w-full bg-transparent text-base font-semibold text-white outline-none" />
        </label>
        <label className="rounded-2xl border border-line bg-black/30 p-3 text-xs text-zinc-500">
          Closes
          <input type="time" step="1800" value={closeTime} onChange={(e) => setCloseTime(e.target.value)} className="mt-1 w-full bg-transparent text-base font-semibold text-white outline-none" />
        </label>
      </div>
      <div className="mt-2 flex items-center justify-between rounded-2xl border border-line bg-black/30 p-3.5">
        <span className="text-sm">
          Online payment
          <span className="block text-xs text-zinc-500">Slot held 10 mins while paying</span>
        </span>
        <button
          onClick={() => setPaymentsEnabled((v) => !v)}
          aria-label="Toggle online payments"
          className={`relative h-8 w-14 shrink-0 rounded-full transition ${paymentsEnabled ? 'bg-amber-500' : 'bg-zinc-700'}`}
        >
          <span className={`absolute top-1 h-6 w-6 rounded-full bg-white transition-all ${paymentsEnabled ? 'left-7' : 'left-1'}`} />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1 rounded-2xl border border-line bg-black/30 p-1">
        {[['upi', 'UPI to my ID'], ['razorpay', 'Razorpay auto']].map(([key, label]) => (
          <button
            key={key}
            onClick={() => setPaymentMethod(key)}
            className={`rounded-xl px-3 py-2 text-sm font-semibold ${paymentMethod === key ? 'bg-amber-500 text-black' : 'text-zinc-400 active:bg-zinc-900'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {paymentMethod === 'upi' && (
        <>
          <label className="mt-2 block rounded-2xl border border-line bg-black/30 p-3.5 text-xs text-zinc-500">
            Your UPI ID (money lands here)
            <input
              value={upiId}
              onChange={(e) => setUpiId(e.target.value.trim())}
              placeholder="yourname@okbank"
              className="mt-1 w-full bg-transparent text-base font-semibold text-white outline-none"
              autoComplete="off"
            />
          </label>
          <label className="mt-2 block rounded-2xl border border-line bg-black/30 p-3.5 text-xs text-zinc-500">
            Payee name shown in UPI apps
            <input
              value={payeeName}
              onChange={(e) => setPayeeName(e.target.value)}
              className="mt-1 w-full bg-transparent text-base font-semibold text-white outline-none"
              autoComplete="off"
            />
          </label>
        </>
      )}
      <label className="mt-2 flex items-center justify-between rounded-2xl border border-line bg-black/30 p-3.5 text-sm">
        Price per 30-min slot (₹)
        <input
          type="number" min="0" step="1" inputMode="numeric"
          value={priceRupees}
          onChange={(e) => setPriceRupees(e.target.value)}
          className="w-20 rounded-xl border border-line bg-black/40 px-3 py-2 text-right font-bold outline-none focus:border-amber-500/70"
        />
      </label>
      <button
        onClick={() => {
          if (!openTime || !closeTime) { setSettingsError('Set both open and close times.'); return; }
          if (openTime === closeTime) { setSettingsError('Open and close times cannot be the same.'); return; }
          setSettingsError('');
          onSaveSettings({
            max_slots_per_day: maxSlots, open_time: openTime, close_time: closeTime,
            price_paise: Math.max(0, Math.round((parseFloat(priceRupees) || 0) * 100)),
            payments_enabled: paymentsEnabled,
            payment_method: paymentMethod,
            upi_id: upiId,
            payee_name: payeeName.trim() || 'Hostel TT',
          });
        }}
        className="mt-3 w-full rounded-2xl bg-amber-500 py-3 font-bold text-black active:bg-amber-400"
      >
        Save settings
      </button>
      {settingsError && <p className="mt-2 text-center text-sm text-red-300">{settingsError}</p>}
      <p className="mt-2 text-xs leading-relaxed text-zinc-500">
        Past-midnight hours work the simple calendar way: close earlier than open
        (e.g. 6:00 AM → 3:00 AM) means each day shows 12:00–3:00 AM slots first,
        closed 3:00–6:00 AM, then 6:00 AM–12:00 AM. Tonight after midnight is
        booked under tomorrow&apos;s date.
      </p>

      <h3 className="mt-6 text-sm font-bold uppercase tracking-wider text-zinc-400">
        Block slots · {dateOffset === 0 ? 'Today' : 'Tomorrow'} ({selectedDate})
      </h3>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="rounded-2xl border border-line bg-black/30 p-3 text-xs text-zinc-500">
          From
          <input type="time" step="1800" value={blockFrom} onChange={(e) => setBlockFrom(e.target.value)} className="mt-1 w-full bg-transparent text-base font-semibold text-white outline-none" />
        </label>
        <label className="rounded-2xl border border-line bg-black/30 p-3 text-xs text-zinc-500">
          Until
          <input type="time" step="1800" value={blockTo} onChange={(e) => setBlockTo(e.target.value)} className="mt-1 w-full bg-transparent text-base font-semibold text-white outline-none" />
        </label>
      </div>
      <input className={`${inputCls} mt-2`} value={blockLabel} onChange={(e) => setBlockLabel(e.target.value)} placeholder="Reason — Maintenance, Tournament…" />
      <button
        disabled={busy || blockFrom === blockTo}
        onClick={async () => {
          setBusy(true);
          try { await onBlockRange({ date: selectedDate, from: blockFrom, to: blockTo, label: blockLabel.trim() }); }
          finally { setBusy(false); }
        }}
        className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl border border-amber-500/50 py-3 font-bold text-amber-300 disabled:opacity-40 active:bg-amber-500/10"
      >
        <Ban size={17} /> Block this range
      </button>

      <h3 className="mt-6 text-sm font-bold uppercase tracking-wider text-zinc-400">Blocked rooms (repeat no-shows)</h3>
      <div className="mt-3 flex gap-2">
        <input className={inputCls} value={banRoom} onChange={(e) => setBanRoom(e.target.value)} placeholder="Room number" />
        <button
          onClick={() => { onToggleBan(banRoom); setBanRoom(''); }}
          disabled={!banRoom.trim()}
          className="shrink-0 rounded-2xl bg-red-500/15 px-4 font-bold text-red-300 disabled:opacity-40"
        >
          Block
        </button>
      </div>
      {blockedRooms.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">No rooms blocked.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {blockedRooms.map((room) => (
            <li key={room} className="flex items-center gap-2 rounded-2xl border border-line bg-black/30 px-3.5 py-2.5 text-sm">
              <ShieldOff size={15} className="text-red-300" />
              <span className="flex-1">Room {normRoom(room)}</span>
              <button onClick={() => onToggleBan(room)} className="flex items-center gap-1 text-xs font-semibold text-zinc-300">
                <Trash2 size={14} /> Unblock
              </button>
            </li>
          ))}
        </ul>
      )}

      <button onClick={onExitAdmin} className="mt-6 w-full py-2 text-sm font-semibold text-zinc-400">
        Exit admin mode
      </button>
    </Sheet>
  );
}
