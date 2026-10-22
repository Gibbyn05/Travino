import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as Notifications from 'expo-notifications';
import { Platform, View } from 'react-native';
import { useEffect, useRef } from 'react';
import { useFonts } from '@expo-google-fonts/nunito';
import { Nunito_800ExtraBold } from '@expo-google-fonts/nunito';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { TravelProvider, useTravel } from '@/src/store';
import { colors } from '@/src/theme';
import { ActivityDraftProvider } from '@/src/activity-draft-provider';

export default function RootLayout() {
  const [fontsLoaded] = useFonts({ Nunito_800ExtraBold });
  if (!fontsLoaded) return <View style={{ flex: 1, backgroundColor: colors.background }}/>;
  return <SafeAreaProvider><TravelProvider><ActivityDraftProvider><StatusBar style="auto"/><AppNavigator/></ActivityDraftProvider></TravelProvider></SafeAreaProvider>;
}

function AppNavigator() {
  const { ready, trips, setSelectedTripId } = useTravel();
  const handledNotificationResponse = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const openPacking = (response: Notifications.NotificationResponse) => {
      const responseId = response.notification.request.identifier;
      if (handledNotificationResponse.current === responseId) return;
      handledNotificationResponse.current = responseId;
      const data = response.notification.request.content.data as { tripId?: string; tab?: string; route?: string } | undefined;
      if (!data?.tripId) return;
      const trip = trips.find((item) => item.id === data.tripId || item.sharedTripId === data.tripId);
      setSelectedTripId(trip?.id ?? data.tripId);
      if (data.route === 'memory-book' && trip) router.push({ pathname: '/memory-book/[country]', params: { country: trip.country || trip.city, tripId: trip.id } } as never);
      else router.push({ pathname: '/trip', params: { tab: data.tab || 'Packing' } } as never);
    };
    const subscription = Notifications.addNotificationResponseReceivedListener(openPacking);
    void Notifications.getLastNotificationResponseAsync().then((response) => { if (response) openPacking(response); }).catch(() => undefined);
    return () => subscription.remove();
  }, [ready, trips, setSelectedTripId]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.background }}/>;
  return <Stack initialRouteName="onboarding" screenOptions={{ headerShown: false, animation: 'fade' }}><Stack.Screen name="onboarding"/><Stack.Screen name="(tabs)"/><Stack.Screen name="new-trip" options={{ animation: 'slide_from_right' }}/><Stack.Screen name="premium" options={{ presentation: 'modal' }}/><Stack.Screen name="activity-browser" options={{ animation: 'slide_from_right' }}/></Stack>;
}
