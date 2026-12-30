import { router } from 'expo-router';
import * as Linking from 'expo-linking';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { authErrorMessage, handleAuthCallback, updatePassword } from '@/src/lib/auth';
import { supabase } from '@/src/lib/supabase';
import { beginRecoveryIntent, clearRecoveryState, markRecoveryFailed, markRecoverySession } from '@/src/auth-recovery';
import { colors } from '@/src/theme';

export default function PasswordReset() {
  const [password, setPassword] = useState(''); const [confirmation, setConfirmation] = useState(''); const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [ready, setReady] = useState(false); const [validated, setValidated] = useState(false); const validatedRecovery = useRef(false); const handled = useRef(new Set<string>());
  useEffect(() => {
    beginRecoveryIntent();
    let active = true;
    const acceptSession = (userId?: string | null) => { if (!active || !markRecoverySession(userId)) return false; validatedRecovery.current = true; setValidated(true); setReady(true); return true; };
    const fail = (message: string) => { if (!active) return; validatedRecovery.current = false; markRecoveryFailed(); setValidated(false); setError(message); setReady(true); };
    const process = async (url: string | null) => {
      if (!active || (url && handled.current.has(url))) return;
      if (url) handled.current.add(url);
      try {
        if (!url) { if (validatedRecovery.current) { setReady(true); return; } fail('This password reset link is missing or has expired. Request a new one to continue.'); return; }
        const result = await handleAuthCallback(url);
        if (result?.error) throw result.error;
        const userId = result?.data?.session?.user?.id;
        if (!acceptSession(userId)) fail('This password reset link is missing or has expired. Request a new one to continue.');
      } catch (e) { fail(authErrorMessage(e)); }
    };
    const subscription = supabase?.auth.onAuthStateChange((event, session) => { if (event === 'PASSWORD_RECOVERY') acceptSession(session?.user?.id); });
    const initial = Linking.getInitialURL().then(process).catch((e) => fail(authErrorMessage(e)));
    void initial;
    return () => { active = false; subscription?.data.subscription.unsubscribe(); };
  }, []);
  const save = async () => { if (!validated) { setError('Open a valid password reset link before choosing a new password.'); return; } if (password.length < 8 || password !== confirmation) { setError('Use at least 8 characters and make both passwords match.'); return; } setBusy(true); setError(''); try { await updatePassword(password); clearRecoveryState(); router.replace('/auth' as never); } catch (e) { setError(authErrorMessage(e)); } finally { setBusy(false); } };
  const requestNewLink = () => { clearRecoveryState(); router.replace('/auth?mode=reset' as never); };
  return <View style={styles.screen}>{!ready ? <ActivityIndicator color={colors.blue}/> : <><Text style={styles.title}>{validated ? 'Choose a new password' : 'Password reset link unavailable'}</Text>{validated ? <><TextInput secureTextEntry placeholder="New password" value={password} onChangeText={setPassword} style={styles.input}/><TextInput secureTextEntry placeholder="Repeat password" value={confirmation} onChangeText={setConfirmation} style={styles.input}/><Pressable disabled={busy} onPress={save} style={styles.button}>{busy ? <ActivityIndicator color="#FFF"/> : <Text style={styles.buttonText}>Save password</Text>}</Pressable></> : <><Text style={styles.error}>{error || 'Open the reset link from your email in this browser.'}</Text><Pressable onPress={requestNewLink} style={styles.link}><Text style={styles.linkText}>Request a new reset email</Text></Pressable></>}{validated && !!error && <Text style={styles.error}>{error}</Text>}</> }</View>;
}
const styles = StyleSheet.create({ screen: { flex: 1, justifyContent: 'center', gap: 14, padding: 24, backgroundColor: colors.background }, title: { fontSize: 26, fontWeight: '800', color: colors.text, textAlign: 'center', marginBottom: 10 }, input: { borderWidth: 1, borderColor: '#D7DCE5', borderRadius: 12, padding: 14, backgroundColor: '#FFF', color: colors.text }, error: { color: '#B42318', textAlign: 'center' }, button: { backgroundColor: colors.blue, borderRadius: 14, padding: 15, alignItems: 'center' }, buttonText: { color: '#FFF', fontWeight: '700' }, link: { alignItems: 'center', paddingVertical: 8 }, linkText: { color: colors.blue, textAlign: 'center', fontWeight: '700' } });
