import { Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import storage from './persistent-storage';
import { clearPendingInvite, readPendingInvite } from '../invite-links';
import { supabase } from './supabase';
import { isAnonymousUser } from '../auth-state';
import { clearRecoveryState } from '../auth-recovery';
import { accountDeletionConfirmed } from '../account-deletion';
import type { TransferSelection } from '../account-deletion-transfer';
import { runAppleAuth } from '../apple-auth-flow';

export const AUTH_CALLBACK_URL = 'travino://auth/callback';
export const PASSWORD_RESET_URL = 'travino://auth/reset';
export const WEB_AUTH_CALLBACK_URL = 'https://travino.site/auth/callback';
export const WEB_PASSWORD_RESET_URL = 'https://travino.site/auth/reset';

export function authErrorMessage(error: unknown) {
  const value = error as { message?: unknown; code?: unknown } | null;
  const message = String(value?.message ?? (error instanceof Error ? error.message : error ?? 'Something went wrong'));
  return value?.code ? `${message} (${String(value.code)})` : message;
}

export { isAnonymousUser };

export async function signUpWithEmail(email: string, password: string) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const pendingInvite = Platform.OS === 'web' ? await readPendingInvite() : null;
  const emailRedirectTo = Platform.OS === 'web' && pendingInvite
    ? `${WEB_AUTH_CALLBACK_URL}?next=${encodeURIComponent(`/invite/${pendingInvite}`)}`
    : Platform.OS === 'web' ? WEB_AUTH_CALLBACK_URL : AUTH_CALLBACK_URL;
  return supabase.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo } });
}

export async function signInWithEmail(email: string, password: string) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  return supabase.auth.signInWithPassword({ email: email.trim(), password });
}

export async function sendPasswordReset(email: string) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  return supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: Platform.OS === 'web' ? WEB_PASSWORD_RESET_URL : PASSWORD_RESET_URL });
}

/** Links the current anonymous identity without replacing its user id. */
export async function linkGuestEmail(email: string, password: string) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const user = (await supabase.auth.getSession()).data.session?.user;
  if (!isAnonymousUser(user)) throw new Error('This account is already permanent.');
  return supabase.auth.updateUser({ email: email.trim(), password });
}

export async function updatePassword(password: string) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  return supabase.auth.updateUser({ password });
}

function randomAppleNonce() {
  return `${Crypto.randomUUID()}${Crypto.randomUUID()}`.replace(/-/g, '');
}

/** Native Apple sign-in. Anonymous users use identity linking to preserve their user id. */
export async function signInOrLinkApple() {
  if (Platform.OS !== 'ios') throw new Error('Apple sign-in is only available on iPhone and iPad.');
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const client = supabase;
  const currentUser = (await client.auth.getSession()).data.session?.user;
  const result = await runAppleAuth({
    isAvailable: () => AppleAuthentication.isAvailableAsync(),
    createNonce: randomAppleNonce,
    hashNonce: (nonce) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, nonce),
    signIn: ({ nonce }) => AppleAuthentication.signInAsync({
      requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      nonce,
    }),
    signInWithIdToken: (token, nonce) => client.auth.signInWithIdToken({ provider: 'apple', token, nonce }),
    linkIdentity: (token, nonce) => client.auth.linkIdentity({ provider: 'apple', token, nonce }),
  }, Boolean(currentUser && isAnonymousUser(currentUser)));
  if (result.displayName) {
    const { error } = await client.rpc('ensure_my_profile', { p_display_name: result.displayName });
    if (error) console.warn('[Auth] Apple profile name sync failed', error.message);
  }
  return result;
}

export async function handleAuthCallback(url: string) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const parsed = Linking.parse(url);
  const code = typeof parsed.queryParams?.code === 'string' ? parsed.queryParams.code : undefined;
  if (code) return supabase.auth.exchangeCodeForSession(code);
  const fragment = url.split('#')[1] ?? '';
  const params = new URLSearchParams(fragment);
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken && refreshToken) return supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  return { data: { session: null, user: null }, error: null };
}

export async function signOut(options: { localOnly?: boolean } = {}) {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut(options.localOnly ? { scope: 'local' } : undefined);
  if (error) throw error;
  clearRecoveryState();
  await clearPendingInvite();
}

/** Loads the server-validated ownership transfer preview without deleting anything. */
export async function getAccountDeletionPreview() {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const { data, error } = await supabase.functions.invoke('delete-account', { body: { mode: 'preview' } });
  if (error) throw error;
  return data as { ok: true; trips: Array<{ trip_id: string; title: string; eligible_members: Array<{ user_id: string; display_name: string }> }> };
}

/** Calls the account deletion contract. Local state is cleared only after { ok: true }. */
export async function deleteAccount(transfers: TransferSelection[] = []) {
  if (!supabase) throw new Error('Supabase is not configured for this build.');
  const { data, error } = await supabase.functions.invoke('delete-account', { body: { transfers } });
  if (error) throw error;
  if (!accountDeletionConfirmed(data, null)) throw new Error('Account deletion was not confirmed.');
  return data as { ok: true };
}

export async function recordNewsletterConsent(enabled: boolean) {
  if (!enabled) return;
  const consent = { wording: 'Travino may send occasional product updates and travel tips from Travino.', source: 'signup', consentedAt: new Date().toISOString() };
  await storage.setItem('@travino/newsletter-consent-v1', JSON.stringify(consent));
  const user = (await supabase?.auth.getSession())?.data.session?.user;
  if (user && supabase) {
    const { error } = await supabase.from('profiles').update({ newsletter_opt_in: true, newsletter_consent_wording: consent.wording, newsletter_consent_at: consent.consentedAt, newsletter_consent_source: consent.source }).eq('id', user.id);
    if (error) console.warn('[Auth] Newsletter consent could not be synced', error.message);
  }
}
