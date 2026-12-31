import { createClient } from '@supabase/supabase-js';

// Data layer switch:
// - VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY set  -> live Supabase (shared, real-time)
// - otherwise                                       -> demo mode (localStorage + sample bookings)
const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && anonKey);
export const supabase = isSupabaseConfigured ? createClient(url, anonKey) : null;
export const ADMIN_PIN = import.meta.env.VITE_ADMIN_PIN || '2140';
