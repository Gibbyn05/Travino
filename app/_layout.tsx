import { router, Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { Platform, View } from 'react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFonts } from '@expo-google-fonts/nunito';
import { Nunito_800ExtraBold, Nunito_800ExtraBold_Italic } from '@expo-google-fonts/nunito';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TravelProvider, useTravel } from '@/src/store';
import { colors } from '@/src/theme';
import { ActivityDraftProvider } from '@/src/activity-draft-provider';
import { supabase, getCurrentUser } from '@/src/lib/supabase';
import { canEnterApp } from '@/src/auth-state';
import { applyAuthEvent } from '@/src/session-lifecycle';
import { clearRecoveryState, isRecoveryActive, markRecoverySession, shouldRedirectToOnboarding } from '@/src/auth-recovery';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Nunito_800ExtraBold, Nunito_800ExtraBold_Italic });
  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: colors.background }}/>;
  return <SafeAreaProvider><AuthAwareTravelProvider><ActivityDraftProvider><StatusBar style="auto"/><AppNavigator/></ActivityDraftProvider></AuthAwareTravelProvider></SafeAreaProvider>;
}

function AuthAwareTravelProvider({ children }: { children: ReactNode }) {
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    if (!supabase) return;
    const subscription = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') markRecoverySession(session?.user?.id);
      if (event === 'SIGNED_OUT') clearRecoveryState();
      const result = applyAuthEvent(event, session);
      if ((result.transitioned || event === 'SIGNED_OUT') && !isRecoveryActive()) setGeneration((value) => value + 1);
    });
    return () => subscription.data.subscription.unsubscribe();
  }, []);
  return <TravelProvider key={generation}>{children}</TravelProvider>;
}

function AppNavigator() {
  const { ready, trips, setSelectedTripId } = useTravel();
  const pathname = usePathname();
  const [authReady, setAuthReady] = useState(!supabase);
  const [user, setUser] = useState<Awaited<ReturnType<typeof getCurrentUser>>>(null);
  const handledNotificationResponse = useRef<string | null>(null);
  useEffect(() => {
    if (!supabase) return;
    let active = true;
    void getCurrentUser().then((current) => { if (active) { setUser(current); setAuthReady(true); } }).catch((error) => { console.error('[Auth] Session bootstrap failed', error); if (active) setAuthReady(true); });
    const subscription = supabase.auth.onAuthStateChange((_event, session) => { if (active) { setUser(session?.user ?? null); setAuthReady(true); } });
    return () => { active = false; subscription.data.subscription.unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const openPacking = (response: Notifications.NotificationResponse) => {
      const responseId = response.notification.request.identifier;
      if (handledNotificationResponse.current === responseId) return;
      handledNotificationResponse.current = responseId;
      const data = response.notification.request.content.data as { tripId?: string; tab?: string; route?: string; event?: string } | undefined;
      if (!data?.tripId) return;
      // The trip is not on this device until the invitation is answered on Home.
      if (data.event === 'member_added') { router.push('/' as never); return; }
      const trip = trips.find((item) => item.id === data.tripId || item.sharedTripId === data.tripId);
      setSelectedTripId(trip?.id ?? data.tripId);
      if (data.route === 'memory-book' && trip) router.push({ pathname: '/memory-book/[country]', params: { country: trip.country || trip.city, tripId: trip.id } } as never);
      else router.push({ pathname: '/trip', params: { tab: data.tab || 'Packing' } } as never);
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(openPacking);
    void Notifications.getLastNotificationResponseAsync().then((response) => { if (response) openPacking(response); }).catch(() => undefined);
    return () => subscription.remove();
  }, [ready, trips, setSelectedTripId]);
  const publicRoute = (Platform.OS === 'web' && (pathname === '/' || pathname === '/(tabs)' || pathname === '/premium')) || pathname.startsWith('/invite') || pathname.startsWith('/web/invite') || pathname === '/support' || pathname === '/auth' || pathname.startsWith('/auth/callback') || pathname.startsWith('/auth/reset');
  const recoveryActive = isRecoveryActive() || pathname.startsWith('/auth/reset');
  const requireAuth = Boolean(supabase) && !canEnterApp(user) && !publicRoute && !recoveryActive;
  useEffect(() => {
    if (!ready || !authReady) return;
    if (requireAuth && !publicRoute) router.replace('/auth' as never);
    else if (shouldRedirectToOnboarding(pathname, canEnterApp(user), recoveryActive)) router.replace('/onboarding');
  }, [authReady, pathname, publicRoute, ready, requireAuth, recoveryActive, user]);
  if (!ready || !authReady) return <View style={{ flex: 1, backgroundColor: colors.background }}/>;
  return <Stack initialRouteName={requireAuth ? 'auth' : 'onboarding'} screenOptions={{ headerShown: false, animation: 'fade' }}><Stack.Screen name="auth"/><Stack.Screen name="auth/callback"/><Stack.Screen name="auth/reset"/><Stack.Screen name="invite/[token]"/><Stack.Screen name="support"/><Stack.Screen name="onboarding"/><Stack.Screen name="(tabs)"/><Stack.Screen name="new-trip" options={{ animation: 'slide_from_right' }}/><Stack.Screen name="premium" options={{ presentation: 'modal' }}/><Stack.Screen name="activity-browser" options={{ animation: 'slide_from_right' }}/></Stack>;
}
