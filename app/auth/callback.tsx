import { router, useLocalSearchParams } from 'expo-router';
import * as Linking from 'expo-linking';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { authErrorMessage, handleAuthCallback } from '@/src/lib/auth';
import { readPendingInvite } from '@/src/invite-links';
import { useTravel } from '@/src/store';
import { colors } from '@/src/theme';

function validInternalPath(value: unknown): value is string { return typeof value === 'string' && /^\/(?!\/)/.test(value) && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) && !/[\\]/.test(value); }

export default function AuthCallback() {
  const params = useLocalSearchParams<{ next?: string }>(); const { ready } = useTravel(); const [error, setError] = useState(''); const handled = useRef(new Set<string>());
  useEffect(() => { if (!ready) return; let active = true; const process = async (url: string | null) => { if (!active || !url || handled.current.has(url)) return; handled.current.add(url); try { const parsed = Linking.parse(url); const callbackError = parsed.queryParams?.error_description ?? parsed.queryParams?.error; if (callbackError) throw new Error(String(callbackError)); const result = await handleAuthCallback(url); if (result?.error) throw result.error; const next = parsed.queryParams?.next ?? params.next; const pending = await readPendingInvite(); if (validInternalPath(next)) router.replace(next as never); else if (pending) router.replace({ pathname: '/invite/[token]', params: { token: pending } } as never); else router.replace('/'); } catch (e) { if (active) setError(authErrorMessage(e)); } }; const subscription = Linking.addEventListener('url', ({ url }) => { void process(url); }); void Linking.getInitialURL().then(process).catch((e) => active && setError(authErrorMessage(e))); return () => { active = false; subscription.remove(); }; }, [params.next, ready]);
  return <View style={styles.screen}>{error ? <><Text style={styles.error}>{error}</Text><Text style={styles.link} onPress={() => router.replace('/auth' as never)}>Return to sign in</Text></> : <><ActivityIndicator color={colors.blue}/><Text style={styles.text}>Signing you in…</Text></>}</View>;
}
const styles = StyleSheet.create({ screen: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: colors.background }, text: { color: colors.text }, error: { color: '#B42318', textAlign: 'center' }, link: { color: colors.blue, textAlign: 'center' } });
