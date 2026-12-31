import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { ensureGuestIdentity, supabase } from './lib/supabase';
import { parseTravelDate } from './dates';
import { deviceTimeZone, zoneOffsetMinutes } from './travel-info';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export type TripNotification =
  | { event: 'member_added'; tripId: string; tripTitle: string; recipientId: string }
  | { event: 'packing_assigned'; tripId: string; tripTitle: string; recipientId: string; itemTitle: string };

export type ReminderTrip = {
  id: string;
  title: string;
  city: string;
  country?: string;
  destinationTimeZone?: string;
  startDate: string;
  endDate: string;
  activities: { title: string; date: string; startTime: string }[];
  packing?: { done: boolean }[];
  memories?: { id: string }[];
  expenses?: { date?: string }[];
  expenseRemindersEnabled?: boolean;
  startTime?: string;
  reminderNotificationIds?: string[];
  departureReminderNotificationId?: string;
};
export type LocalTripReminder = { title: string; body: string; when: Date; route?: 'trip' | 'packing' | 'memory-book' };
export type ReminderPreferences = {
  departurePacking: boolean;
  documents: boolean;
  dailyPhotos: boolean;
  memoryBookFollowUp: boolean;
  plans: boolean;
  expenses: boolean;
};
export const DEFAULT_REMINDER_PREFERENCES: ReminderPreferences = {
  departurePacking: true,
  documents: true,
  dailyPhotos: true,
  memoryBookFollowUp: true,
  plans: true,
  expenses: false,
};
export const EXPENSE_REMINDER_FEATURE_FLAG = false;

function atLocalTime(day: Date, daysOffset: number, hour: number, minute = 0) {
  const reminder = new Date(day);
  reminder.setDate(reminder.getDate() + daysOffset);
  reminder.setHours(hour, minute, 0, 0);
  return reminder;
}

function localDateFor(value: string, hour: number, minute: number, daysOffset = 0) {
  const day = parseTravelDate(value);
  if (!day) return null;
  return atLocalTime(day, daysOffset, hour, minute);
}

function departureInstant(trip: ReminderTrip) {
  const day = trip.startDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!day) return parseTravelDate(trip.startDate);
  const time = trip.startTime?.match(/^(\d{1,2}):?(\d{2})$/);
  const hour = time ? Math.min(23, Number(time[1])) : 9;
  const minute = time ? Math.min(59, Number(time[2])) : 0;
  const zone = trip.destinationTimeZone;
  if (!zone) return localDateFor(trip.startDate, hour, minute);
  const wallClock = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), hour, minute);
  let instant = new Date(wallClock);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const offset = zoneOffsetMinutes(zone, instant);
    if (offset === null) break;
    instant = new Date(wallClock - offset * 60_000);
  }
  return instant;
}

export function departureReminderForTrip(trip: ReminderTrip): LocalTripReminder | null {
  const departure = departureInstant(trip);
  if (!departure) return null;
  const when = new Date(departure.getTime() - 24 * 60 * 60 * 1000);
  if (when.getTime() <= Date.now()) return null;
  const unchecked = (trip.packing ?? []).filter((item) => !item.done).length;
  const count = unchecked ? ` ${unchecked} ${unchecked === 1 ? 'packing item is' : 'packing items are'} still unchecked.` : '';
  return { title: `Time to pack! ${trip.title} leaves tomorrow`, body: `Open your packing list.${count}`, when };
}

export async function requestLocalNotificationPermission() {
  if (Platform.OS === 'web') return 'unavailable' as const;
  const current = await Notifications.getPermissionsAsync();
  if (current.status === 'granted') return 'granted' as const;
  const result = await Notifications.requestPermissionsAsync();
  return result.status === 'granted' ? 'granted' as const : 'denied' as const;
}

export async function cancelDepartureReminder(notificationId?: string) {
  if (!notificationId || Platform.OS === 'web') return;
  await Notifications.cancelScheduledNotificationAsync(notificationId).catch(() => undefined);
}

function reminderEntries(trip: ReminderTrip, preferences: ReminderPreferences = DEFAULT_REMINDER_PREFERENCES): LocalTripReminder[] {
  const entries: LocalTripReminder[] = [];
  const start = parseTravelDate(trip.startDate);
  const end = parseTravelDate(trip.endDate);
  if (!start || !end) return entries;
  if (preferences.departurePacking) {
    const reminder = departureReminderForTrip(trip);
    if (reminder) entries.push({ ...reminder, route: 'packing' });
  }
  if (preferences.documents) {
    const reminder = localDateFor(trip.startDate, 18, 0, -1);
    if (reminder) entries.push({ title: `Check your documents and tickets for ${trip.title}`, body: 'Open your trip to review the details.', when: reminder, route: 'trip' });
  }
  if (preferences.dailyPhotos) {
    const day = new Date(start);
    while (day.getTime() <= end.getTime()) {
      const when = atLocalTime(day, 0, 20, 30);
      if (when.getTime() > Date.now()) entries.push({ title: "Add today's photos to your memory book", body: `Keep ${trip.title}'s memories together.`, when, route: 'memory-book' });
      day.setDate(day.getDate() + 1);
    }
  }
  if (preferences.memoryBookFollowUp) {
    const nextDay = localDateFor(trip.endDate, 12, 0, 1);
    if (nextDay) entries.push({ title: 'Trip is over, finish your memory book', body: `Add the final memories from ${trip.title}.`, when: nextDay, route: 'memory-book' });
    if (!(trip.memories?.length ?? 0)) {
      const followUp = localDateFor(trip.endDate, 12, 0, 8);
      if (followUp) entries.push({ title: 'Trip is over, finish your memory book', body: `Your ${trip.title} memory book is still waiting.`, when: followUp, route: 'memory-book' });
    }
  }
  if (preferences.plans && trip.activities.length === 0) {
    const reminder = localDateFor(trip.startDate, 12, 0, -7);
    if (reminder) entries.push({ title: `Add some plans to ${trip.title}`, body: 'A few plans can make the trip easier to enjoy.', when: reminder, route: 'trip' });
  }
  if (EXPENSE_REMINDER_FEATURE_FLAG && preferences.expenses && trip.expenseRemindersEnabled) {
    const day = new Date(start);
    while (day.getTime() <= end.getTime()) {
      const when = atLocalTime(day, 0, 20, 30);
      if (when.getTime() > Date.now()) entries.push({ title: `Add today's expenses for ${trip.title}`, body: 'Keep the shared trip costs up to date.', when, route: 'trip' });
      day.setDate(day.getDate() + 1);
    }
  }
  return entries.filter((entry) => entry.when.getTime() > Date.now()).sort((a, b) => a.when.getTime() - b.when.getTime());
}

export function remindersForTrip(trip: ReminderTrip, preferences?: ReminderPreferences) {
  return reminderEntries(trip, preferences);
}

export async function scheduleAllTripReminders(trip: ReminderTrip, preferences: ReminderPreferences = DEFAULT_REMINDER_PREFERENCES) {
  if (Platform.OS === 'web') return { status: 'unavailable' as const, ids: [], reminders: [] as LocalTripReminder[] };
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Trip reminders', importance: Notifications.AndroidImportance.DEFAULT });
  }
  const oldIds = [...(trip.reminderNotificationIds ?? []), trip.departureReminderNotificationId].filter(Boolean) as string[];
  await Promise.all(oldIds.map((id) => Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined)));
  const permission = await Notifications.getPermissionsAsync();
  if (permission.status !== 'granted') return { status: 'denied' as const, ids: [], reminders: reminderEntries(trip, preferences) };
  const reminders = reminderEntries(trip, preferences);
  const ids = await Promise.all(reminders.map((reminder) => Notifications.scheduleNotificationAsync({
    content: {
      title: reminder.title,
      body: reminder.body,
      sound: 'default',
      data: { tripId: trip.id, route: reminder.route ?? 'trip', tab: reminder.route === 'packing' ? 'Packing' : 'Overview' },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: reminder.when },
  })));
  return { status: 'scheduled' as const, ids, reminders };
}

/** Register this installation with Expo and attach its push token to the signed-in profile. */
export async function registerForPushNotifications() {
  if (!supabase) return { registered: false, reason: 'Notifications are unavailable right now.' };
  const projectId = Constants.expoConfig?.extra?.eas?.projectId || process.env.EXPO_PUBLIC_EAS_PROJECT_ID;
  if (!projectId) return { registered: false, reason: 'Notifications are unavailable right now.' };

  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Trip updates',
      importance: Notifications.AndroidImportance.DEFAULT,
    });
  }

  const permission = await Notifications.getPermissionsAsync();
  let status = permission.status;
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return { registered: false, reason: 'Push notifications are turned off for this app.' };

  const user = await ensureGuestIdentity();
  if (!user) return { registered: false, reason: 'No signed-in profile is available.' };
  const result = await Notifications.getExpoPushTokenAsync({ projectId });
  const deviceTimeZoneName = deviceTimeZone();
  const { error } = await supabase.from('push_tokens').upsert({
    user_id: user.id,
    expo_push_token: result.data,
    platform: Platform.OS,
    device_time_zone: deviceTimeZoneName,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'expo_push_token' });
  if (error) throw error;
  // Keep the legacy direct-invite function working while all new activity
  // notifications read from push_tokens.
  await supabase.from('push_devices').upsert({
    user_id: user.id,
    expo_push_token: result.data,
    platform: Platform.OS,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'expo_push_token' });
  return { registered: true as const };
}

export async function sendTripNotification(notification: TripNotification) {
  if (!supabase) throw new Error('Notifications are unavailable right now.');
  const { data, error } = await supabase.functions.invoke('trip-notifications', { body: notification });
  if (error) throw error;
  return data as { ok: boolean; pushSent: boolean; reason?: string };
}
