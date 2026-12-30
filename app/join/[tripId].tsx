import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Field } from '@/src/forms';
import { readInvite } from '@/src/invites';
import { ensureGuestIdentity, supabase } from '@/src/lib/supabase';
import { colors, fonts } from '@/src/theme';
import { AccentText, PrimaryButton } from '@/src/ui';
import { useTravel } from '@/src/store';
import { formatTripDates } from '@/src/dates';

export default function JoinTrip() {
  const { tripId, invite: rawInvite } = useLocalSearchParams<{ tripId: string; invite?: string }>();
  const { trips, addMember, createTrip, setSelectedTripId, saveProfile } = useTravel();
  const [name, setName] = useState('');
  const localTrip = trips.find((item) => item.id === tripId);
  const sharedTrip = useMemo(() => readInvite(rawInvite), [rawInvite]);
  const trip = localTrip ?? sharedTrip;
  const join = async () => {
    if (!trip || !name.trim()) return;
    const user = await ensureGuestIdentity().catch(() => null);
    saveProfile(name.trim());
    if (supabase && user) { try { await supabase.rpc('ensure_my_profile', { p_display_name: name.trim() }); } catch { /* Joining remains possible if profile sync is temporarily unavailable. */ } }
    if (localTrip) {
      addMember(localTrip.id, name.trim(), user?.id);
      setSelectedTripId(localTrip.id);
    } else {
      const id = createTrip({ ...sharedTrip!, sharedTripId: tripId, members: [...sharedTrip!.members, name.trim()] });
      setSelectedTripId(id);
    }
    if (supabase && user && sharedTrip?.ownerId && sharedTrip.ownerId !== user.id) {
      const { error } = await supabase.from('travel_trip_memberships').upsert({
        trip_id: tripId,
        owner_id: sharedTrip.ownerId,
        member_id: user.id,
        display_name: name.trim(),
        trip_title: sharedTrip.title,
        joined_via_invite: true,
      }, { onConflict: 'trip_id,owner_id,member_id' });
      if (error) console.error('[Notifications] Could not register joined trip membership', error);
    }
    router.replace('/trip');
  };
  return <View style={s.page}>
    <Text style={s.eyebrow}>Travino</Text>
    <AccentText text={trip ? `Join ${trip.title}` : 'This invite is unavailable'} style={s.title}/>
    {trip && <><Text style={s.copy}>{trip.city}, {trip.country} · {formatTripDates(trip.startDate, trip.endDate)}</Text><Text style={s.copy}>Enter your name to join the trip.</Text><Field value={name} onChangeText={setName} placeholder="Your name"/><PrimaryButton title="Join trip" icon="person-add-outline" onPress={join} disabled={!name.trim()}/></>}
  </View>;
}

const s = StyleSheet.create({ page: { flex: 1, backgroundColor: colors.background, padding: 24, paddingTop: 96, gap: 18 }, eyebrow: { color: colors.blue, fontSize: 13, fontWeight: '600' }, title: { color: colors.text, fontFamily: fonts.heading, fontSize: 36, fontWeight: '700', letterSpacing: -.5, lineHeight: 46 }, copy: { color: colors.muted, fontSize: 16, lineHeight: 25, marginBottom: 8 } });
