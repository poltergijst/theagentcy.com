import { createClient } from '@supabase/supabase-js';

// Server only: the service role key bypasses Row Level Security.
// Created on demand so that a build does not need the keys.
export function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Supabase server configuration is missing.');
  return createClient(url, key, { auth: { persistSession: false } });
}
