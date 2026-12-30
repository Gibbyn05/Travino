import { createClient } from '@supabase/supabase-js';
import storage from './persistent-storage';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

// Native builds use SQLite while web uses localStorage. Keeping this platform
// adapter outside the shared module prevents Metro from bundling SQLite WASM for web.
export const supabase = url && key ? createClient(url, key, { auth: { storage, persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } }) : null;

/** Creates a scoped anonymous Supabase identity for a guest who joins by invite link. */
export async function getCurrentUser() {
  if (!supabase) return null;
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session?.user ?? null;
}

/** Reuses the current identity and preserves the existing guest sign-in fallback. */
export async function ensureGuestIdentity(options: { createIfMissing?: boolean } = { createIfMissing: false }) {
  if (!supabase) return null;
  const current = await getCurrentUser();
  if (current) return current;
  if (!options.createIfMissing) return null;
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
  return data.user;
}
