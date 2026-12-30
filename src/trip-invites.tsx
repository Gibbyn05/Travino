import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { getCurrentUser, supabase } from './lib/supabase';
import storage from './lib/persistent-storage';
import { canCreateTrip } from './lib/entitlements';
import { listMySharedTripMemberInvites, readCanonicalTrip, respondToSharedTripMemberInvite, type TargetedTripInvite } from './shared-trips';
import { useTravel } from './store';
import { colors, fonts } from './theme';
import { AccentText } from './ui';

// The server drops an invitation once it is accepted, so an accepted trip that
// has not loaded yet is remembered here, also if the app closes in between.
const unloadedKey = (userId: string) => `@travino/accepted-trip-invites-v1:${userId}`;
async function readUnloaded(userId: string): Promise<TargetedTripInvite[]> {
  try {
    const saved = JSON.parse(await storage.getItem(unloadedKey(userId)) || '[]');
    return Array.isArray(saved) ? saved.filter((invite) => invite?.id && invite?.trip_id) : [];
  } catch { return []; }
}

/** Trip invitations from friends. Renders nothing when there are none. */
export function TripInvites() {
  const { trips, isPlus, joinSharedTrip } = useTravel();
  const [invites, setInvites] = useState<TargetedTripInvite[]>([]);
  const [busyId, setBusyId] = useState('');
  const [problem, setProblem] = useState<{ id: string; text: string } | null>(null);
  // Accepted on the server, but the trip has not been loaded on this device yet.
  const accepted = useRef(new Map<string, TargetedTripInvite>());

  const refresh = useCallback(async () => {
    const user = supabase ? await getCurrentUser() : null;
    if (!user) return setInvites([]);
    accepted.current = new Map((await readUnloaded(user.id)).map((invite) => [invite.id, invite]));
    if (accepted.current.size) setInvites([...accepted.current.values()]);
    const pending = await listMySharedTripMemberInvites();
    setInvites([...accepted.current.values(), ...pending.filter((invite) => !accepted.current.has(invite.id))]);
  }, []);
  useFocusEffect(useCallback(() => {
    const load = () => { void refresh().catch((error) => console.warn('[Invites] Could not load trip invitations', error)); };
    load();
    const visibility = AppState.addEventListener('change', (state) => { if (state === 'active') load(); });
    return () => visibility.remove();
  }, [refresh]));

  const respond = async (invite: TargetedTripInvite, accept: boolean) => {
    if (busyId) return;
    setProblem(null);
    const alreadyHere = trips.some((trip) => trip.sharedTripId === invite.trip_id || trip.id === invite.trip_id);
    // Check before accepting, so nobody joins a trip their plan cannot show.
    if (accept && !alreadyHere && !canCreateTrip(trips, isPlus)) {
      router.push({ pathname: '/premium', params: { after: 'tabs', reason: 'trip-limit' } } as never);
      return;
    }
    setBusyId(invite.id);
    const remember = async () => {
      const user = await getCurrentUser();
      if (user) await storage.setItem(unloadedKey(user.id), JSON.stringify([...accepted.current.values()]));
    };
    try {
      if (!accepted.current.has(invite.id)) await respondToSharedTripMemberInvite(invite.id, accept);
      if (accept) {
        accepted.current.set(invite.id, invite);
        await remember();
        const snapshot = await readCanonicalTrip(invite.trip_id);
        if (!snapshot) { setProblem({ id: invite.id, text: 'You joined, but the trip could not be loaded. Try again.' }); return; }
        joinSharedTrip(invite.trip_id, snapshot);
        accepted.current.delete(invite.id);
        await remember();
      }
      setInvites((current) => current.filter((item) => item.id !== invite.id));
      if (accept) router.push({ pathname: '/trip', params: { tab: 'Overview', activityIntent: '' } });
    } catch (error: any) {
      const gone = /no longer|not found|removed/i.test(String(error?.message || ''));
      setProblem({ id: invite.id, text: gone ? 'This invitation is no longer available. Ask for a new one.' : 'Could not send your answer. Try again when you are online.' });
    } finally { setBusyId(''); }
  };

  if (!invites.length) return null;
  return <View style={s.section}>
    <AccentText text={invites.length > 1 ? 'Trip invitations' : 'Trip invitation'} style={s.sectionTitle}/>
    {invites.map((invite) => {
      const busy = busyId === invite.id;
      const joined = accepted.current.has(invite.id);
      return <View key={invite.id} style={s.card} testID={`trip-invite-${invite.id}`}>
        <View style={s.heading}>
          <View style={s.icon}><Ionicons name="airplane" size={22} color={colors.blue}/></View>
          <View style={s.copy}><Text style={s.detail}>{invite.inviter_name} invited you to</Text><Text style={s.title}>{invite.trip_title}</Text></View>
        </View>
        {problem?.id === invite.id && <Text accessibilityLiveRegion="polite" style={s.problem}>{problem.text}</Text>}
        <View style={s.actions}>
          <Pressable accessibilityRole="button" accessibilityLabel={joined ? `Load ${invite.trip_title}` : `Join ${invite.trip_title}`} accessibilityState={{ disabled: Boolean(busyId) }} disabled={Boolean(busyId)} onPress={() => void respond(invite, true)} style={({ pressed }) => [s.action, s.join, (pressed || busyId) && s.pressed]}><Text style={s.joinText}>{busy ? 'One moment…' : joined ? 'Try again' : 'Join trip'}</Text></Pressable>
          {!joined && <Pressable accessibilityRole="button" accessibilityLabel={`Decline ${invite.trip_title}`} accessibilityState={{ disabled: Boolean(busyId) }} disabled={Boolean(busyId)} onPress={() => void respond(invite, false)} style={({ pressed }) => [s.action, s.decline, (pressed || busyId) && s.pressed]}><Text style={s.declineText}>Decline</Text></Pressable>}
        </View>
      </View>;
    })}
  </View>;
}

const s = StyleSheet.create({
  section: { gap: 12, marginTop: 8, marginBottom: 24 },
  sectionTitle: { color: colors.text, fontFamily: fonts.heading, fontSize: 26, lineHeight: 34, fontWeight: '700' },
  card: { gap: 16, padding: 18, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  icon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.blueSoft },
  copy: { flex: 1, minWidth: 0 },
  detail: { color: colors.muted, fontSize: 17, lineHeight: 24 },
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 24, lineHeight: 32, fontWeight: '700' },
  problem: { color: colors.text, fontSize: 17, lineHeight: 24 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  action: { flexGrow: 1, flexBasis: 120, minHeight: 52, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  join: { backgroundColor: colors.blue },
  joinText: { color: '#FFFFFF', fontSize: 18, lineHeight: 25, fontWeight: '700' },
  decline: { borderWidth: 1, borderColor: '#C8E3FF', backgroundColor: colors.surface },
  declineText: { color: colors.blue, fontSize: 18, lineHeight: 25, fontWeight: '700' },
  pressed: { opacity: .72 },
});
