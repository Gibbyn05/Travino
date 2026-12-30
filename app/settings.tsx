import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import { Card } from '@/src/ui';
import { colors, fonts } from '@/src/theme';
import { useTravel } from '@/src/store';
import { authErrorMessage, signOut } from '@/src/lib/auth';

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: () => void }) {
  return <Pressable accessibilityRole="switch" accessibilityLabel={label} accessibilityState={{ checked: value }} onPress={onChange} style={[s.toggle, value && s.toggleOn]}><Text style={[s.toggleText, value && s.toggleTextOn]}>{value ? 'On' : 'Off'}</Text></Pressable>;
}

function Row({ icon, title, copy, right, onPress, danger = false }: { icon: keyof typeof Ionicons.glyphMap; title: string; copy?: string; right?: ReactNode; onPress?: () => void; danger?: boolean }) {
  const content = <><View style={[s.icon, danger && s.dangerIcon]}><Ionicons name={icon} size={18} color={danger ? colors.pink : colors.blue}/></View><View style={s.rowBody}><Text style={[s.rowTitle, danger && s.dangerText]}>{title}</Text>{copy ? <Text style={s.rowCopy}>{copy}</Text> : null}</View>{right}{onPress ? <Ionicons name="chevron-forward" size={17} color={danger ? colors.pink : colors.muted}/> : null}</>;
  return onPress ? <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [s.row, pressed && s.pressed]}>{content}</Pressable> : <View style={s.row}>{content}</View>;
}

export default function SettingsScreen() {
  const { memoryBooksPublicByDefault, setMemoryBooksPublicByDefault, tripRemindersEnabled, setTripRemindersEnabled, tripReminderPreferences, setTripReminderPreference, friendActivityNotificationsEnabled, tripMemberNotificationsEnabled, setFriendActivityNotificationsEnabled, setTripMemberNotificationsEnabled, isPlus, plusDebugEnabled, setPlusDebugEnabled } = useTravel();
  const handleSignOut = async () => { try { await signOut(); router.replace('/auth' as never); } catch (error) { console.error('[Auth] Sign out failed', error); Alert.alert('Could not sign out', authErrorMessage(error)); } };
  return <ScrollView style={s.page} contentContainerStyle={s.content} showsVerticalScrollIndicator={false}>
    <View style={s.header}><Pressable accessibilityRole="button" accessibilityLabel="Back to profile" onPress={() => router.back()} style={s.back}><Ionicons name="chevron-back" size={22} color={colors.text}/></Pressable><Text style={s.headerTitle}>Settings</Text><View style={s.headerSpacer}/></View>
    <Text style={s.intro}>Keep Travino calm, private and useful for the way you travel.</Text>

    <Text style={s.sectionLabel}>Sharing</Text>
    <Card style={s.card}><Row icon={memoryBooksPublicByDefault ? 'globe-outline' : 'lock-closed-outline'} title="Memory books" copy={memoryBooksPublicByDefault ? 'Public to accepted friends by default' : 'Private by default'} right={<View style={s.choiceRow}><Pressable accessibilityRole="button" onPress={() => setMemoryBooksPublicByDefault(false)} style={[s.choice, !memoryBooksPublicByDefault && s.choiceActive]}><Text style={[s.choiceText, !memoryBooksPublicByDefault && s.choiceTextActive]}>Private</Text></Pressable><Pressable accessibilityRole="button" onPress={() => setMemoryBooksPublicByDefault(true)} style={[s.choice, memoryBooksPublicByDefault && s.choiceActive]}><Text style={[s.choiceText, memoryBooksPublicByDefault && s.choiceTextActive]}>Public</Text></Pressable></View>}/></Card>

    <Text style={s.sectionLabel}>Notifications</Text>
    <Card style={s.card}>
      <Row icon={tripRemindersEnabled ? 'notifications-outline' : 'notifications-off-outline'} title="Trip reminders" copy="Local reminders for the trips you create" right={<Toggle label="Toggle trip reminders" value={tripRemindersEnabled} onChange={() => setTripRemindersEnabled(!tripRemindersEnabled)}/>}/>
      <View style={s.divider}/><Row icon={friendActivityNotificationsEnabled ? 'images-outline' : 'notifications-off-outline'} title="Friend activity" copy="When friends add memory book photos" right={<Toggle label="Toggle friend activity notifications" value={friendActivityNotificationsEnabled} onChange={() => setFriendActivityNotificationsEnabled(!friendActivityNotificationsEnabled)}/>}/>
      <View style={s.divider}/><Row icon={tripMemberNotificationsEnabled ? 'people-outline' : 'notifications-off-outline'} title="Trip member activity" copy="When someone joins one of your trips" right={<Toggle label="Toggle trip member notifications" value={tripMemberNotificationsEnabled} onChange={() => setTripMemberNotificationsEnabled(!tripMemberNotificationsEnabled)}/>}/>
      {(['departurePacking', 'documents', 'dailyPhotos', 'memoryBookFollowUp', 'plans'] as const).map((key) => <View key={key}><View style={s.divider}/><Row icon="notifications-outline" title={notificationLabels[key].title} copy={notificationLabels[key].copy} right={<Toggle label={`Toggle ${notificationLabels[key].title}`} value={tripReminderPreferences[key]} onChange={() => setTripReminderPreference(key, !tripReminderPreferences[key])}/>}/></View>)}
    </Card>

    <Text style={s.sectionLabel}>Traveler handle</Text>
    <Card style={s.card}><Row icon="at-outline" title="Traveler code" copy="Editing will be available after the account profile contract is verified." /></Card>

    {__DEV__ && <><Text style={s.sectionLabel}>Developer tools</Text><Card style={s.card}><Row icon="flask-outline" title="Pro debug access" copy={plusDebugEnabled ? 'Pro is on for local testing.' : 'Free limits are active.'} right={<Toggle label="Toggle Pro debug access" value={plusDebugEnabled} onChange={() => setPlusDebugEnabled(!plusDebugEnabled)}/>}/><View style={s.divider}/><Row icon="eye-outline" title="Preview onboarding" copy="Review the welcome flow without changing your profile or trips." onPress={() => router.push({ pathname: '/onboarding', params: { preview: '1', source: 'settings' } } as never)}/><View style={s.divider}/><Row icon="sparkles-outline" title="View paywall" copy="See Travino Pro plans and benefits." onPress={() => router.push({ pathname: '/premium', params: { after: 'tabs', reason: 'profile' } } as never)}/></Card></>}

    <Text style={s.sectionLabel}>Danger zone</Text>
    <Card style={[s.card, s.dangerCard]}><Row danger icon="log-out-outline" title="Sign out" copy="Sign out of this Travino account." onPress={handleSignOut}/><View style={s.divider}/><Row danger icon="trash-outline" title="Delete account" copy="Unavailable until transfer and server deletion are verified. Shared trips will require an active member you choose to take them over. Subscription cancellation is separate." /></Card>
    <Text style={s.footerNote}>{isPlus ? 'Travino Pro is active on this account.' : 'You can keep using Travino for free.'}</Text>
  </ScrollView>;
}

const notificationLabels = {
  departurePacking: { title: 'Packing reminder', copy: 'Before departure' },
  documents: { title: 'Documents reminder', copy: 'The evening before departure' },
  dailyPhotos: { title: 'Daily photo reminder', copy: 'Every evening during a trip' },
  memoryBookFollowUp: { title: 'Memory book follow-up', copy: 'After your trip and one week later' },
  plans: { title: 'Planning reminder', copy: 'One week before an empty trip' },
} as const;

const s = StyleSheet.create({ page: { flex: 1, backgroundColor: colors.background }, content: { paddingHorizontal: 16, paddingTop: 50, paddingBottom: 100 }, header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }, back: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }, headerTitle: { color: colors.text, fontFamily: fonts.heading, fontSize: 25, fontWeight: '800' }, headerSpacer: { width: 42 }, intro: { color: colors.muted, fontSize: 14, lineHeight: 20, marginBottom: 25 }, sectionLabel: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginTop: 20, marginBottom: 9, marginLeft: 3 }, card: { paddingHorizontal: 14, paddingVertical: 5, backgroundColor: colors.surface }, dangerCard: { borderColor: '#F3CBD5' }, row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 11, paddingVertical: 10 }, icon: { width: 38, height: 38, borderRadius: 13, backgroundColor: colors.blueSoft, alignItems: 'center', justifyContent: 'center' }, dangerIcon: { backgroundColor: '#FFF0F3' }, rowBody: { flex: 1, minWidth: 0 }, rowTitle: { color: colors.text, fontSize: 14, lineHeight: 19, fontWeight: '700' }, rowCopy: { color: colors.muted, fontSize: 12, lineHeight: 17, marginTop: 2 }, dangerText: { color: colors.pink }, divider: { height: StyleSheet.hairlineWidth, marginLeft: 49, backgroundColor: colors.border }, toggle: { minWidth: 42, height: 28, paddingHorizontal: 9, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EEF0F3' }, toggleOn: { backgroundColor: colors.blue }, toggleText: { color: colors.muted, fontSize: 10, fontWeight: '900' }, toggleTextOn: { color: '#FFFFFF' }, choiceRow: { flexDirection: 'row', gap: 7, marginTop: 9 }, choice: { minHeight: 30, paddingHorizontal: 11, borderRadius: 12, justifyContent: 'center', backgroundColor: '#EEF0F3' }, choiceActive: { backgroundColor: colors.blue }, choiceText: { color: colors.muted, fontSize: 11, fontWeight: '800' }, choiceTextActive: { color: '#FFFFFF' }, pressed: { opacity: .72 }, footerNote: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 24 } });
