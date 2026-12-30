import * as ImagePicker from 'expo-image-picker';
import { Alert, AppState } from 'react-native';
import { createContext, ReactNode, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { stockCoverForCountry } from './country-images';
import { ensureGuestIdentity, getCurrentUser, supabase } from './lib/supabase';
import storage from './lib/persistent-storage';
import { flushQueuedMessages } from './friend-chat';
import { countryForTimeZone, deviceTimeZone, resolvedDestinationTimeZone, resolvedHomeTimeZone } from './travel-info';
import { CompletionState } from './travel-levels';
import { restoreItem } from './restore-item';
import { prepareMemoryPhoto } from './memory-photo-processing';
import { canAddMemoryPhoto, canCreateTrip, isPlus as resolveIsPlus, TravinoPlan } from './lib/entitlements';
import { addRevenueCatCustomerInfoListener, configureRevenueCat, hasRevenueCatEntitlement, isRevenueCatAvailable, logInRevenueCat, logOutRevenueCat, readCachedRevenueCatEntitlement, refreshRevenueCatCustomerInfo } from './lib/revenuecat';
import { cancelDepartureReminder, DEFAULT_REMINDER_PREFERENCES, registerForPushNotifications, requestLocalNotificationPermission, scheduleAllTripReminders, ReminderPreferences } from './notifications';
import { joinedTrip, mergeCanonicalTrip, readCanonicalTrip, syncCanonicalTrip, type SharedTripSnapshot } from './shared-trips';
import { clearDeliveredTicks, reconcileRejectedPacking, withoutPendingTicks } from './packing-reconciliation';
import { accountStateKey } from './auth-state';
import { readOwnedScopedCache } from './account-cache';
import { activateSession, currentSessionIdentity, isCurrentSession, runIdentityBound, type SessionIdentity } from './session-lifecycle';

export type Activity = { id: string; title: string; date: string; startTime: string; endTime?: string; location?: string; note?: string; participants?: string[]; createdBy?: string };
export type PackingItem = { id: string; title: string; person?: string; category: string; done: boolean; /** Set while a tick has not reached the server. */ donePending?: string; visibility?: 'private' | 'shared'; assignedTo?: string; createdBy?: string };
export type TripMember = { accountId: string; displayName: string; avatarUrl?: string | null; role: 'owner' | 'member' };
export type WishReaction = 'like' | 'meh' | 'dislike';
export type Wish = { id: string; name: string; category: string; location?: string; note?: string; link?: string; voted: boolean; reactions?: Record<string, { displayName: string; reaction: WishReaction }> };
// `caption` is deliberately separate from the older trip-note `text`: every
// photo can carry its own short scrapbook caption.
export type MemoryLayout = { x: number; y: number; scale: number; rotation: number; pageStyle?: 'single' };
// `bookPage` is a zero-based scrapbook page. Each memory owns exactly one page.
export type MemorySaveState = 'saving' | 'saved' | 'retry';
export type Memory = { id: string; image: string; thumbnail?: string; date: string; location?: string; text?: string; caption?: string; bookPage?: number; layout?: MemoryLayout; saveState?: MemorySaveState; saveError?: string; uploadReady?: boolean; sourceWidth?: number; sourceHeight?: number };
export type MemoryBookVisibility = 'public' | 'private';
export type Trip = { id: string; sharedTripId?: string; title: string; city: string; country: string; currency?: string; destinationTimeZone?: string; startDate: string; startTime?: string; endDate: string; createdAt?: string; completedAt?: string; completionState?: CompletionState; members: string[]; memberAccountIds?: Record<string, string>; sharedMembers?: TripMember[]; coverImage?: string; icon?: string; color?: string; reminderNotificationIds?: string[]; departureReminderNotificationId?: string; memoryBookVisibility?: MemoryBookVisibility; activities: Activity[]; packing: PackingItem[]; wishes: Wish[]; memories: Memory[] };
export type DraftTrip = Pick<Trip, 'title' | 'city' | 'country' | 'startDate' | 'endDate' | 'members' | 'coverImage'> & Partial<Pick<Trip, 'sharedTripId' | 'sharedMembers' | 'icon' | 'color' | 'destinationTimeZone' | 'startTime'>>;
type StoredState = { profileName: string; profileBio?: string; profileAge?: number; profilePlace?: string; profileCity?: string; profileCountry?: string; profilePhoto?: string; pendingProfilePhoto?: string; profilePhotoState?: MemorySaveState; profilePhotoError?: string; profileFrameId?: string; profileAccessoryId?: string; homeTimeZone?: string; homeCountry?: string; premium: boolean; plan: TravinoPlan; planExpiresAt?: string; plusDebugEnabled: boolean; memoryBooksPublicByDefault: boolean; tripRemindersEnabled: boolean; tripRemindersPrompted: boolean; tripReminderPreferences: ReminderPreferences; friendActivityNotificationsEnabled: boolean; tripMemberNotificationsEnabled: boolean; trips: Trip[]; selectedTripId?: string; onboarded: boolean };

const key = '@travino/state-v2';
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
export const memoryBookIsPublic = (trip: Pick<Trip, 'memoryBookVisibility'>, publicByDefault: boolean) => trip.memoryBookVisibility ? trip.memoryBookVisibility === 'public' : publicByDefault;
const memoryObjectPath = (memory: Memory, userId: string) => {
  const cleanUri = memory.image.split(/[?#]/)[0];
  const extension = (cleanUri.split('.').pop() || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
  return `${userId}/${memory.id.replace(/[^a-z0-9_-]/gi, '_')}.${extension}`;
};
const memoryThumbnailPath = (memory: Memory, userId: string) => `${userId}/${memory.id.replace(/[^a-z0-9_-]/gi, '_')}-thumb.jpg`;
const profileAvatarPath = (userId: string) => `${userId}/avatar-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
const defaultHomeTimeZone = deviceTimeZone();
const initial: StoredState = { profileName: '', homeTimeZone: defaultHomeTimeZone, homeCountry: countryForTimeZone(defaultHomeTimeZone), premium: false, plan: 'free', plusDebugEnabled: false, memoryBooksPublicByDefault: false, tripRemindersEnabled: false, tripRemindersPrompted: false, tripReminderPreferences: DEFAULT_REMINDER_PREFERENCES, friendActivityNotificationsEnabled: true, tripMemberNotificationsEnabled: true, trips: [], onboarded: false };
const timeZoneFieldsNeedMigration = (raw: unknown, hydrated: StoredState) => {
  if (!raw || typeof raw !== 'object') return false;
  const saved = raw as Partial<StoredState>;
  if (saved.homeTimeZone !== hydrated.homeTimeZone || saved.homeCountry !== hydrated.homeCountry) return true;
  const savedTrips = Array.isArray(saved.trips) ? saved.trips : [];
  return hydrated.trips.some((trip, index) => savedTrips[index]?.destinationTimeZone !== trip.destinationTimeZone);
};
const stateFrom = (value: unknown): StoredState | null => {
  if (!value || typeof value !== 'object' || !Array.isArray((value as StoredState).trips)) return null;
  const state = value as StoredState;
  const homeTimeZone = resolvedHomeTimeZone(state.homeTimeZone, state.homeCountry, defaultHomeTimeZone);
  const plan: TravinoPlan = state.plan ?? (state.premium ? 'plus' : 'free');
  return {
    ...initial,
    ...state,
    // Older builds defaulted onboarding to true. A profile name is the
    // minimum durable signal that onboarding was actually completed.
    onboarded: Boolean(state.onboarded && state.profileName?.trim()),
    plan,
    premium: plan === 'plus',
    plusDebugEnabled: Boolean(state.plusDebugEnabled),
    tripRemindersEnabled: Boolean(state.tripRemindersEnabled),
    tripRemindersPrompted: Boolean(state.tripRemindersPrompted),
    tripReminderPreferences: { ...DEFAULT_REMINDER_PREFERENCES, ...(state.tripReminderPreferences ?? {}) },
    friendActivityNotificationsEnabled: state.friendActivityNotificationsEnabled !== false,
    tripMemberNotificationsEnabled: state.tripMemberNotificationsEnabled !== false,
    homeTimeZone,
    homeCountry: state.homeCountry ?? countryForTimeZone(homeTimeZone),
    trips: state.trips.map((trip) => ({ ...trip, destinationTimeZone: resolvedDestinationTimeZone(trip.city, trip.country, trip.destinationTimeZone, homeTimeZone), coverImage: stockCoverForCountry(trip.country) })),
  };
};
type Store = StoredState & { ready: boolean; isPlus: boolean; selectedTrip?: Trip; refreshSharedTripMembers: (tripId?: string) => Promise<void>; setSelectedTripId: (id?: string) => void; saveProfile: (name: string, bio?: string) => void; completeOnboarding: (profile: { name: string; age: number; place: string; city?: string; country?: string }) => void; setProfilePhoto: (uri?: string) => Promise<void>; retryProfilePhoto: () => void; setProfileFrame: (frameId?: string) => void; setProfileAccessory: (accessoryId?: string) => void; setPlan: (plan: TravinoPlan, planExpiresAt?: string) => void; setPlusDebugEnabled: (enabled: boolean) => void; setTripRemindersEnabled: (enabled: boolean) => void; setTripReminderPreference: (key: keyof ReminderPreferences, enabled: boolean) => void; setFriendActivityNotificationsEnabled: (enabled: boolean) => void; setTripMemberNotificationsEnabled: (enabled: boolean) => void; createTrip: (draft: DraftTrip) => string; joinSharedTrip: (sharedTripId: string, snapshot: SharedTripSnapshot) => void; updateTrip: (id: string, patch: Partial<Trip>) => void; setTripCompletionState: (id: string, state?: CompletionState) => void; deleteTrip: (id: string) => void; addMember: (tripId: string, name: string, accountId?: string) => void; addActivity: (tripId: string, item: Omit<Activity, 'id'>) => void; updateActivity: (tripId: string, activityId: string, patch: Partial<Activity>) => void; removeActivity: (tripId: string, activityId: string) => void; restoreActivity: (tripId: string, item: Activity, index: number) => void; addPacking: (tripId: string, item: Omit<PackingItem, 'id' | 'done'>) => void; togglePacking: (tripId: string, itemId: string) => void; removePacking: (tripId: string, itemId: string) => void; restorePacking: (tripId: string, item: PackingItem, index: number) => void; copyPacking: (fromTripId: string, toTripId: string, categories: string[]) => void; addWish: (tripId: string, item: Omit<Wish, 'id' | 'voted' | 'reactions'>) => void; toggleWish: (tripId: string, wishId: string) => void; setWishReaction: (tripId: string, wishId: string, voterId: string, displayName: string, reaction?: WishReaction) => void; removeWish: (tripId: string, wishId: string) => void; moveWishToPlan: (tripId: string, wishId: string) => void; addPhoto: (tripId: string, page?: number) => Promise<'saved' | 'limit' | 'cancelled'>; setMemoryCaption: (tripId: string, memoryId: string, caption: string) => void; setMemoryLayout: (tripId: string, memoryId: string, layout: MemoryLayout) => void; removeMemory: (tripId: string, memoryId: string) => void; setMemoryBooksPublicByDefault: (isPublic: boolean) => void; setTripMemoryBookVisibility: (tripId: string, visibility?: MemoryBookVisibility) => void; syncMemoryBookPhotos: () => Promise<number>; setPremium: (premium: boolean) => void; markOnboarded: () => void };
const TravelContext = createContext<Store | null>(null);

async function syncMemoryPhoto(trip: Trip, memory: Memory, userId: string, bookPublic: boolean, contentType = 'image/jpeg') {
  if (!supabase) return false;
  const path = memoryObjectPath(memory, userId);
  const thumbnailPath = memoryThumbnailPath(memory, userId);
  const startedAt = Date.now();
  try {
    const [imageBlob, thumbnailBlob] = await Promise.all([
      fetch(memory.image).then((response) => response.blob()),
      fetch(memory.thumbnail || memory.image).then((response) => response.blob()),
    ]);
    // The full photo and the reader thumbnail intentionally travel together.
    // Supabase does not offer byte progress here, so the UI exposes a clear
    // saving/retry state instead of a misleading percentage.
    const [imageUpload, thumbnailUpload] = await Promise.all([
      supabase.storage.from('memory-book').upload(path, imageBlob, { contentType, upsert: true }),
      supabase.storage.from('memory-book').upload(thumbnailPath, thumbnailBlob, { contentType: 'image/jpeg', upsert: true }),
    ]);
    if (imageUpload.error || thumbnailUpload.error) return false;
    const { error } = await supabase.from('memory_book_entries').upsert({ user_id: userId, object_path: path, trip_id: trip.id, trip_title: trip.title, city: memory.location || trip.city, country: trip.country, taken_on: memory.date, caption: memory.caption ?? memory.text ?? '', book_public: bookPublic }, { onConflict: 'object_path' });
    console.info(`[Travino memory timing] upload ${memory.id}: ${Date.now() - startedAt}ms`);
    return !error;
  } catch { return false; }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const queuedMemoryIds = new Set<string>();
let memoryUploadTail: Promise<void> = Promise.resolve();

function enqueueMemoryPhotoUpload(
  trip: Trip,
  memory: Memory,
  publicByDefault: boolean,
  onState: (state: MemorySaveState, error?: string, persistRemotely?: boolean) => void,
  identity: SessionIdentity,
) {
  const queueKey = `${identity.userId}:${identity.generation}:${memory.id}`;
  if (queuedMemoryIds.has(queueKey)) return;
  queuedMemoryIds.add(queueKey);
  memoryUploadTail = memoryUploadTail.catch(() => undefined).then(async () => {
    try {
      if (!isCurrentSession(identity)) return;
      if (!supabase) {
        onState('saved', undefined, false);
        return;
      }
      onState('saving');
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (!isCurrentSession(identity)) return;
        if (await runIdentityBound(identity, () => syncMemoryPhoto(trip, memory, identity.userId, memoryBookIsPublic(trip, publicByDefault)))) {
          if (!isCurrentSession(identity)) return;
          onState('saved', undefined, true);
          return;
        }
        if (attempt < 2) await sleep(1_000 * (2 ** attempt));
      }
      throw new Error('Could not save just now');
    } catch (error) {
      onState('retry', error instanceof Error ? error.message : 'Could not save just now');
    } finally {
      queuedMemoryIds.delete(queueKey);
    }
  });
}

let profilePhotoUploadTail: Promise<void> = Promise.resolve();

type ProfilePhotoUpload = { publicUrl: string; path: string };

async function saveProfileAvatarUrl(userId: string, publicUrl: string, displayName: string) {
  const client = supabase;
  if (!client) throw new Error('Supabase client is not configured. Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY.');
  const { error: ensureError } = await client.rpc('ensure_my_profile', { p_display_name: displayName.trim() || 'Traveler' });
  if (ensureError) throw new Error(`Profile setup failed: ${formatSupabaseError(ensureError)}`);
  const { data, error } = await client.from('profiles').update({ avatar_url: publicUrl }).eq('id', userId).select('id, avatar_url').maybeSingle();
  if (error) throw new Error(`Profile avatar update failed: ${formatSupabaseError(error)}`);
  if (!data?.id || data.avatar_url !== publicUrl) throw new Error('Profile avatar update returned no row. Check the profiles SELECT and UPDATE RLS policies.');
}

async function uploadProfilePhoto(uri: string, userId: string, displayName: string): Promise<ProfilePhotoUpload> {
  if (!supabase) return { publicUrl: uri, path: uri };
  const contentType = 'image/jpeg';
  let image: ArrayBuffer;
  try {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`Image picker file read returned HTTP ${response.status}`);
    image = await response.arrayBuffer();
    if (!image || image.byteLength === 0) {
      throw new Error('Image picker did not return image bytes');
    }
  } catch (error) {
    throw new Error(`Step picker failed: ${formatSupabaseError(error)}`);
  }
  const path = profileAvatarPath(userId);
  if (!path.startsWith(`${userId}/`)) throw new Error(`Step upload failed: Storage path is not inside the current user folder (${path})`);
  console.info('[Profile photo] Uploading avatar', { userId, path, contentType, uriScheme: uri.split(':', 1)[0] || 'unknown', byteLength: image.byteLength });
  const { error: uploadError } = await supabase.storage.from('profile-avatars').upload(path, image, { contentType, upsert: false });
  if (uploadError) throw new Error(`Step upload failed: ${formatSupabaseError(uploadError)}`);
  const { data } = supabase.storage.from('profile-avatars').getPublicUrl(path);
  const publicUrl = data.publicUrl;
  if (!publicUrl) throw new Error('Storage did not return a public profile photo URL');
  console.info('[Profile photo] Uploaded avatar', { path, publicUrl });
  await saveProfileAvatarUrl(userId, publicUrl, displayName);
  console.info('[Profile photo] Saved avatar URL to profile', { userId, publicUrl });
  return { publicUrl, path };
}

function enqueueProfilePhotoUpload(
  uri: string,
  displayName: string,
  onState: (state: MemorySaveState, value?: ProfilePhotoUpload, error?: string) => void,
  identity: SessionIdentity,
) {
  profilePhotoUploadTail = profilePhotoUploadTail.catch(() => undefined).then(async () => {
    try {
      if (!isCurrentSession(identity)) return;
      if (!supabase) throw new Error('Supabase client is not configured. Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_ANON_KEY.');
      onState('saving');
      for (let attempt = 0; attempt < 3; attempt += 1) {
        if (!isCurrentSession(identity)) return;
        try {
          const uploaded = await runIdentityBound(identity, () => uploadProfilePhoto(uri, identity.userId, displayName));
          if (!isCurrentSession(identity)) return;
          onState('saved', uploaded);
          return;
        } catch (error) {
          if (attempt === 2) throw error;
          await sleep(1_000 * (2 ** attempt));
        }
      }
    } catch (error) {
      const message = formatSupabaseError(error);
      console.error('[Profile photo] Upload or profile update failed', { error: message });
      if (!isCurrentSession(identity)) return;
      if (!__DEV__) Alert.alert('Profile photo could not be saved', message, [{ text: 'OK' }]);
      onState('retry', undefined, message);
    }
  });
}

function formatSupabaseError(error: unknown) {
  const value = error as { message?: unknown; code?: unknown; details?: unknown; hint?: unknown } | null;
  const lines = [String(value?.message ?? (error instanceof Error ? error.message : error))];
  if (value?.code) lines.push(`code: ${String(value.code)}`);
  if (value?.details) lines.push(`details: ${String(value.details)}`);
  if (value?.hint) lines.push(`hint: ${String(value.hint)}`);
  return lines.join(' · ');
}

function enqueueProfilePhotoRemoval(onComplete: (saved: boolean) => void, identity: SessionIdentity) {
  profilePhotoUploadTail = profilePhotoUploadTail.catch(() => undefined).then(async () => {
    try {
      if (!isCurrentSession(identity)) return;
      if (!supabase) { onComplete(true); return; }
      const { data: files, error: filesError } = await supabase.storage.from('profile-avatars').list(identity.userId, { limit: 100 });
      if (filesError) throw filesError;
      if (!isCurrentSession(identity)) return;
      const paths = (files ?? []).map((file) => `${identity.userId}/${file.name}`);
      const [{ data: updatedProfile, error: profileError }, removeResult] = await Promise.all([
        supabase.from('profiles').update({ avatar_url: null }).eq('id', identity.userId).select('id').maybeSingle(),
        paths.length ? supabase.storage.from('profile-avatars').remove(paths) : Promise.resolve({ error: null }),
      ]);
      if (profileError) throw profileError;
      if (removeResult.error) throw removeResult.error;
      if (!isCurrentSession(identity)) return;
      if (!updatedProfile?.id) {
        const { error: ensureError } = await supabase.rpc('ensure_my_profile', { p_display_name: 'Traveler' });
        if (ensureError) throw ensureError;
      }
      onComplete(true);
    } catch {
      onComplete(false);
    }
  });
}

async function syncMemoryBooks(trips: Trip[], publicByDefault: boolean) {
  if (!supabase) return 0;
  const user = await ensureGuestIdentity().catch(() => null);
  if (!user) return trips.reduce((total, trip) => total + trip.memories.length, 0);
  let failures = 0;
  for (const trip of trips) for (const memory of trip.memories) if (!await syncMemoryPhoto(trip, memory, user.id, memoryBookIsPublic(trip, publicByDefault))) failures += 1;
  return failures;
}

async function syncMemoryBookDefault(userId: string, isPublic: boolean) {
  if (!supabase) return;
  await supabase.from('profiles').update({ memory_book_public: isPublic }).eq('id', userId);
}

async function syncPlan(userId: string, plan: TravinoPlan, planExpiresAt?: string) {
  if (!supabase) return;
  await supabase.from('profiles').update({ plan, plan_expires_at: planExpiresAt ?? null }).eq('id', userId);
}

async function fetchProfileRecord(client: NonNullable<typeof supabase>, userId: string): Promise<{ id: string; avatar_url?: string | null; plan?: TravinoPlan; plan_expires_at?: string | null; friend_activity_notifications_enabled?: boolean; trip_member_notifications_enabled?: boolean; time_zone?: string | null } | null | undefined> {
  const current = await client.from('profiles').select('id, avatar_url, plan, plan_expires_at, friend_activity_notifications_enabled, trip_member_notifications_enabled, time_zone').eq('id', userId).maybeSingle();
  if (!current.error) return current.data;
  // Keep existing users working while the entitlement migration is rolling out.
  const legacy = await client.from('profiles').select('id, avatar_url').eq('id', userId).maybeSingle();
  if (legacy.error) {
    console.error('[Travel] Could not read profile record', legacy.error);
    return undefined;
  }
  return legacy.data;
}

async function syncMemoryCaption(memory: Memory, userId: string) {
  if (!supabase) return;
  const path = memoryObjectPath(memory, userId);
  await supabase.from('memory_book_entries').update({ caption: memory.caption ?? '' }).eq('user_id', userId).eq('object_path', path);
}

async function removeMemoryFromCloud(memory: Memory, userId: string) {
  if (!supabase) return;
  const path = memoryObjectPath(memory, userId);
  const thumbnailPath = memoryThumbnailPath(memory, userId);
  await Promise.all([
    supabase.from('memory_book_entries').delete().eq('user_id', userId).eq('object_path', path),
    supabase.storage.from('memory-book').remove([path, thumbnailPath]),
  ]);
}

async function flushDirectMessageOutbox() {
  const client = supabase;
  if (!client) return;
  const user = await ensureGuestIdentity().catch(() => null);
  if (!user) return;
  await flushQueuedMessages(user.id, async (message) => {
    const { data, error } = await client.rpc('send_direct_message', {
      p_friendship_id: message.friendship_id,
      p_recipient_id: message.recipient_id,
      p_client_id: message.client_id,
      p_body: message.body,
    });
    return error || !data ? null : data;
  });
}

export function TravelProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<StoredState>(initial); const [ready, setReady] = useState(false); const [revenueCatPlus, setRevenueCatPlus] = useState<boolean | undefined>(undefined);
  const remoteWrites = useRef(Promise.resolve());
  const activeUserId = useRef<string | undefined>(undefined);
  const stateStorageKey = useRef(key);
  const sessionIdentity = useRef<SessionIdentity | null>(null);
  const resumedMemoryUploads = useRef(new Set<string>());
  const resumedProfilePhotoUpload = useRef(false);
  useEffect(() => {
    let active = true;
    const load = async () => {
      let next = initial;
      let local: StoredState | null = null;
      const client = supabase;
      let remoteUser: { id: string } | null = null;
      let migrateRemote = false;
      let currentUser: Awaited<ReturnType<typeof getCurrentUser>> = null;

      try {
        currentUser = client ? await getCurrentUser().catch((error) => { console.error('[Travel] Could not read Supabase session', error); return null; }) : null;
        if (currentUser) {
          activeUserId.current = currentUser.id;
          stateStorageKey.current = accountStateKey(currentUser.id);
          sessionIdentity.current = activateSession(currentUser.id);
        } else {
          sessionIdentity.current = currentSessionIdentity();
        }
        const cache = await readOwnedScopedCache(storage, currentUser ? stateStorageKey.current : `${key}:no-session`);
        local = cache.value ? stateFrom(JSON.parse(cache.value)) : null;
        if (local) next = local;
      } catch (error) {
        console.error('[Travel] Could not read local state', error);
      }

      try {
        if (client) {
          const user = currentUser;
          if (user) {
            remoteUser = user;
            activeUserId.current = user.id;
            void client.from('profiles').update({ time_zone: deviceTimeZone() }).eq('id', user.id).then(({ error }) => { if (error) console.warn('[Notifications] Could not update device time zone', error.message); });
            const [{ data }, remoteProfile] = await Promise.all([
              client.from('travel_states').select('payload').eq('user_id', user.id).maybeSingle(),
              fetchProfileRecord(client, user.id),
            ]);
            const remote = stateFrom(data?.payload);
            if (remote) {
              next = remote;
              migrateRemote = timeZoneFieldsNeedMigration(data?.payload, remote);
            } else {
              await client.from('travel_states').upsert({ user_id: user.id, payload: next, updated_at: new Date().toISOString() });
            }

            // A missing profile must be recreated, but it must not count as
            // completed onboarding. This keeps recovery on the welcome flow.
            if (remoteProfile === null) {
              const { error: ensureProfileError } = await client.rpc('ensure_my_profile', { p_display_name: next.profileName || 'Traveler' });
              if (ensureProfileError) console.error('[Travel] Could not recreate missing profile', ensureProfileError);
              next = { ...next, onboarded: false };
            }
            if (remoteProfile?.avatar_url) next = { ...next, profilePhoto: remoteProfile.avatar_url, profilePhotoState: 'saved' };
            if (remoteProfile?.plan === 'plus' || remoteProfile?.plan === 'free') next = { ...next, plan: remoteProfile.plan, premium: remoteProfile.plan === 'plus', planExpiresAt: remoteProfile.plan_expires_at ?? undefined };
            if (remoteProfile) next = {
              ...next,
              friendActivityNotificationsEnabled: remoteProfile.friend_activity_notifications_enabled !== false,
              tripMemberNotificationsEnabled: remoteProfile.trip_member_notifications_enabled !== false,
              homeTimeZone: remoteProfile.time_zone || next.homeTimeZone,
            };
            const sharedTrips = await Promise.all(next.trips.map(async (trip) => {
              if (!trip.sharedTripId) return trip;
              const snapshot = await readCanonicalTrip(trip.sharedTripId);
              if (!snapshot) return trip;
              return mergeCanonicalTrip(trip, snapshot, currentUser?.id);
            }));
            next = { ...next, trips: sharedTrips };
          }
        }
      } catch (error) {
        console.error('[Travel] Could not hydrate remote state', error);
      }

      if (local?.pendingProfilePhoto && (local.profilePhotoState === 'saving' || local.profilePhotoState === 'retry')) next = { ...next, pendingProfilePhoto: local.pendingProfilePhoto, profilePhotoState: local.profilePhotoState, profilePhotoError: local.profilePhotoError };
      if (active && (!sessionIdentity.current || isCurrentSession(sessionIdentity.current))) {
        setState(next);
        await storage.setItem(stateStorageKey.current, JSON.stringify(next)).catch(() => undefined);
        if (migrateRemote && client && remoteUser && (!sessionIdentity.current || isCurrentSession(sessionIdentity.current))) await client.from('travel_states').upsert({ user_id: remoteUser.id, payload: next, updated_at: new Date().toISOString() });
        setReady(true);
      }
    };
    load().catch((error) => {
      console.error('[Travel] Startup hydration failed', error);
      if (active) setReady(true);
    });
    return () => { active = false; };
  }, []);
  const persistRemote = (next: StoredState) => { const client = supabase; if (!client || !ready || !activeUserId.current || !sessionIdentity.current) return; const expectedUserId = activeUserId.current; const expectedIdentity = sessionIdentity.current; remoteWrites.current = remoteWrites.current.catch(() => undefined).then(async () => { if (!isCurrentSession(expectedIdentity)) return; const user = await getCurrentUser(); if (!user || user.id !== expectedUserId || !isCurrentSession(expectedIdentity)) return; const { error } = await client.from('travel_states').upsert({ user_id: user.id, payload: { ...next, trips: next.trips.map(withoutPendingTicks) }, updated_at: new Date().toISOString() }); if (error) throw error; if (!isCurrentSession(expectedIdentity)) return; for (const trip of next.trips) {
    const delivered = await syncCanonicalTrip(trip, user.id);
    if (!isCurrentSession(expectedIdentity)) return;
    if (delivered.length) setState((current) => {
      const settled = { ...current, trips: current.trips.map((item) => item.id === trip.id ? clearDeliveredTicks(item, delivered) : item) };
      void storage.setItem(stateStorageKey.current, JSON.stringify(settled)).catch(() => undefined);
      return settled;
    });
  } }).catch(async (error) => {
    console.error('[Travel] Remote state sync failed', error);
    const errorCode = typeof error === 'object' && error && 'code' in error ? String((error as { code?: unknown }).code || '') : '';
    if (errorCode !== '42501' || !isCurrentSession(expectedIdentity)) return;
    const currentUser = await getCurrentUser().catch(() => null);
    if (!currentUser || currentUser.id !== expectedUserId || !isCurrentSession(expectedIdentity)) return;
    for (const trip of next.trips.filter((item) => item.sharedTripId || item.packing.some((packed) => packed.donePending))) {
      const snapshot = await readCanonicalTrip(trip.sharedTripId || trip.id).catch(() => null);
      if (!snapshot || !isCurrentSession(expectedIdentity)) continue;
      setState((current) => {
        const repaired = { ...current, trips: current.trips.map((item) => item.id === trip.id ? reconcileRejectedPacking(item, snapshot.packing) : item) };
        void storage.setItem(stateStorageKey.current, JSON.stringify(repaired)).catch(() => undefined);
        return repaired;
      });
    }
  }); };
  useEffect(() => {
    if (!ready || !supabase) return;
    const flush = () => { void flushDirectMessageOutbox(); };
    flush();
    const interval = setInterval(flush, 15_000);
    const appState = AppState.addEventListener('change', (nextState) => { if (nextState === 'active') flush(); });
    return () => { clearInterval(interval); appState.remove(); };
  }, [ready]);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    let unsubscribe: () => void = () => undefined;
    void readCachedRevenueCatEntitlement().then((cached) => { if (active) setRevenueCatPlus(cached); });
    if (!isRevenueCatAvailable()) return () => { active = false; };
    configureRevenueCat();
    const applyCustomerInfo = (customerInfo: Parameters<typeof hasRevenueCatEntitlement>[0]) => {
      if (active) setRevenueCatPlus(hasRevenueCatEntitlement(customerInfo));
    };
    unsubscribe = addRevenueCatCustomerInfoListener(applyCustomerInfo);
    const syncUser = async (userId?: string) => {
      if (userId) await logInRevenueCat(userId);
      else await logOutRevenueCat();
      const customerInfo = await refreshRevenueCatCustomerInfo();
      if (customerInfo) applyCustomerInfo(customerInfo);
    };
    void getCurrentUser().then((user) => syncUser(user?.id)).catch(() => undefined);
    const authSubscription = supabase?.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_OUT') void syncUser();
      else if (session?.user?.id) void syncUser(session.user.id);
    });
    return () => {
      active = false;
      unsubscribe();
      authSubscription?.data.subscription.unsubscribe();
    };
  }, [ready]);
  const change = (update: (current: StoredState) => StoredState, syncRemotely = true) => setState((current) => { if (supabase && sessionIdentity.current && !isCurrentSession(sessionIdentity.current)) return current; const next = update(current); storage.setItem(stateStorageKey.current, JSON.stringify(next)).catch(() => undefined); if (syncRemotely) persistRemote(next); return next; });
  const rescheduleTripReminders = (trip: Trip, enabled = state.tripRemindersEnabled, preferences = state.tripReminderPreferences) => {
    if (!enabled) {
      const ids = [...(trip.reminderNotificationIds ?? []), trip.departureReminderNotificationId].filter(Boolean) as string[];
      ids.forEach((id) => { void cancelDepartureReminder(id); });
      if (ids.length) change((current) => ({ ...current, trips: current.trips.map((item) => item.id === trip.id ? { ...item, reminderNotificationIds: [], departureReminderNotificationId: undefined } : item) }));
      return;
    }
    void scheduleAllTripReminders(trip, preferences).then((result) => {
      change((current) => ({ ...current, trips: current.trips.map((item) => item.id === trip.id ? { ...item, reminderNotificationIds: result.ids, departureReminderNotificationId: result.ids[0] } : item) }));
    }).catch((error) => console.error('[Notifications] Could not schedule departure reminder', error));
  };
  const stageProfilePhoto = (uri: string) => new Promise<void>((resolve) => {
    setState((current) => {
      const next = { ...current, pendingProfilePhoto: uri, profilePhotoState: 'saving' as const, profilePhotoError: undefined };
      void storage.setItem(stateStorageKey.current, JSON.stringify(next)).catch(() => undefined).finally(resolve);
      return next;
    });
  });
  const updateTrip = (id: string, patch: Partial<Trip>) => {
    const currentTrip = state.trips.find((trip) => trip.id === id);
    if (!currentTrip) return;
    const nextTrip = { ...currentTrip, ...patch, destinationTimeZone: resolvedDestinationTimeZone(patch.city ?? currentTrip.city, patch.country ?? currentTrip.country, patch.destinationTimeZone ?? currentTrip.destinationTimeZone, state.homeTimeZone) };
    change((s) => ({ ...s, trips: s.trips.map((trip) => trip.id === id ? { ...trip, ...patch, destinationTimeZone: resolvedDestinationTimeZone(patch.city ?? trip.city, patch.country ?? trip.country, patch.destinationTimeZone ?? trip.destinationTimeZone, s.homeTimeZone) } : trip) }));
    rescheduleTripReminders(nextTrip);
  };
  const updateTripLocally = (id: string, patch: Partial<Trip>) => {
    const currentTrip = state.trips.find((trip) => trip.id === id);
    if (!currentTrip) return;
    const nextTrip = { ...currentTrip, ...patch };
    change((s) => ({ ...s, trips: s.trips.map((trip) => {
      if (trip.id !== id) return trip;
      const next = { ...trip, ...patch };
      return { ...next, destinationTimeZone: resolvedDestinationTimeZone(next.city, next.country, next.destinationTimeZone, s.homeTimeZone) };
    }) }), false);
    rescheduleTripReminders(nextTrip);
  };
  const setTripRemindersEnabled = (enabled: boolean) => {
    if (!enabled) {
      change((current) => ({ ...current, tripRemindersEnabled: false }));
      state.trips.forEach((trip) => rescheduleTripReminders(trip, false));
      return;
    }
    void requestLocalNotificationPermission().then(async (status) => {
      if (status !== 'granted') {
        Alert.alert('Trip reminders are off', 'Allow notifications in iPhone Settings to receive packing reminders.');
        return;
      }
      change((current) => ({ ...current, tripRemindersEnabled: true }));
      if (state.friendActivityNotificationsEnabled || state.tripMemberNotificationsEnabled) {
        const push = await registerForPushNotifications();
        if (!push.registered && push.reason && push.reason !== 'Push notifications are turned off for this app.') console.warn('[Notifications] Push registration skipped', push.reason);
      }
      state.trips.forEach((trip) => rescheduleTripReminders(trip, true));
    }).catch((error) => { console.error('[Notifications] Could not request local notification permission', error); Alert.alert('Reminders could not be enabled', 'Try again in a moment.'); });
  };
  const setTripReminderPreference = (key: keyof ReminderPreferences, enabled: boolean) => {
    const preferences = { ...state.tripReminderPreferences, [key]: enabled };
    change((current) => ({ ...current, tripReminderPreferences: preferences }));
    if (state.tripRemindersEnabled) state.trips.forEach((trip) => rescheduleTripReminders(trip, true, preferences));
  };
  const setPushPreference = (field: 'friend_activity_notifications_enabled' | 'trip_member_notifications_enabled', key: 'friendActivityNotificationsEnabled' | 'tripMemberNotificationsEnabled', enabled: boolean) => {
    change((current) => ({ ...current, [key]: enabled }));
    void (async () => {
      const user = await ensureGuestIdentity().catch(() => null);
      if (!user || !supabase) return;
      const { error } = await supabase.from('profiles').update({ [field]: enabled, time_zone: deviceTimeZone() }).eq('id', user.id);
      if (error) throw error;
      if (enabled) {
        const result = await registerForPushNotifications();
        if (!result.registered) Alert.alert('Notifications are off', result.reason || 'Allow notifications in iPhone Settings to receive friend activity.');
      }
    })().catch((error) => console.error('[Notifications] Could not update push preference', error));
  };
  const setFriendActivityNotificationsEnabled = (enabled: boolean) => setPushPreference('friend_activity_notifications_enabled', 'friendActivityNotificationsEnabled', enabled);
  const setTripMemberNotificationsEnabled = (enabled: boolean) => setPushPreference('trip_member_notifications_enabled', 'tripMemberNotificationsEnabled', enabled);
  const previousTripCount = useRef<number | null>(null);
  useEffect(() => {
    if (!ready) return;
    const count = state.trips.length;
    if (previousTripCount.current === null) { previousTripCount.current = count; return; }
    if (previousTripCount.current === 0 && count > 0 && !state.tripRemindersPrompted) {
      change((current) => ({ ...current, tripRemindersPrompted: true }), false);
      Alert.alert('Keep packing on track', 'Would you like a local reminder 24 hours before each trip, with any unchecked packing items?', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Turn on reminders', onPress: () => setTripRemindersEnabled(true) },
      ]);
    }
    previousTripCount.current = count;
  }, [ready, state.trips.length, state.tripRemindersPrompted]);
  const reminderAttempts = useRef(new Set<string>());
  useEffect(() => {
    if (!ready || !state.tripRemindersEnabled) return;
    state.trips.forEach((trip) => {
      if (trip.startDate && !(trip.reminderNotificationIds?.length) && !reminderAttempts.current.has(trip.id)) {
        reminderAttempts.current.add(trip.id);
        rescheduleTripReminders(trip, true);
      }
    });
  }, [ready, state.tripRemindersEnabled, state.trips]);
  const reminderTimeZone = useRef(deviceTimeZone());
  useEffect(() => {
    if (!ready) return;
    const rescheduleIfTimeZoneChanged = () => {
      const nextTimeZone = deviceTimeZone();
      if (nextTimeZone === reminderTimeZone.current) return;
      reminderTimeZone.current = nextTimeZone;
      if (state.tripRemindersEnabled) state.trips.forEach((trip) => rescheduleTripReminders(trip, true));
    };
    const subscription = AppState.addEventListener('change', (nextState) => { if (nextState === 'active') rescheduleIfTimeZoneChanged(); });
    rescheduleIfTimeZoneChanged();
    return () => subscription.remove();
  }, [ready, state.tripRemindersEnabled, state.trips, state.tripReminderPreferences]);
  const deleteTrip = (id: string) => {
    const trip = state.trips.find((item) => item.id === id);
    if (trip) rescheduleTripReminders(trip, false);
    change((s) => { const trips = s.trips.filter((item) => item.id !== id); return { ...s, trips, selectedTripId: s.selectedTripId === id ? trips[0]?.id : s.selectedTripId }; });
  };
  const refreshSharedTripMembers = async (tripId?: string) => {
    const targets = state.trips.filter((trip) => trip.sharedTripId && (!tripId || trip.sharedTripId === tripId || trip.id === tripId));
    if (!targets.length) return;
    const currentUser = await getCurrentUser().catch(() => null);
    const results = await Promise.all(targets.map(async (trip) => ({ localId: trip.id, snapshot: await readCanonicalTrip(trip.sharedTripId as string) })));
    setState((current) => ({ ...current, trips: current.trips.map((trip) => {
      const result = results.find((item) => item.localId === trip.id);
      return result?.snapshot ? mergeCanonicalTrip(trip, result.snapshot, currentUser?.id) : trip;
    }) }));
  };
  const sharedTripIds = state.trips.filter((trip) => trip.sharedTripId).map((trip) => trip.sharedTripId).join(',');
  useEffect(() => {
    if (!ready || !sharedTripIds) return;
    const subscription = AppState.addEventListener('change', (nextState) => { if (nextState === 'active') void refreshSharedTripMembers().catch((error) => console.error('[Travel] Shared member refresh failed', error)); });
    return () => subscription.remove();
  }, [ready, sharedTripIds]);
  const setMemoryUploadState = (tripId: string, memoryId: string, saveState: MemorySaveState, saveError?: string, persistRemotely = false) => {
    const apply = (current: StoredState) => ({ ...current, trips: current.trips.map((trip) => trip.id === tripId ? {
      ...trip,
      memories: trip.memories.map((memory) => memory.id === memoryId ? { ...memory, saveState, saveError } : memory),
    } : trip) });
    change(apply, persistRemotely);
  };
  const startMemoryUpload = (trip: Trip, memory: Memory) => {
    const identity = sessionIdentity.current;
    if (!identity || !isCurrentSession(identity)) return;
    enqueueMemoryPhotoUpload(trip, memory, state.memoryBooksPublicByDefault, (saveState, saveError, persistRemotely) => {
      if (!isCurrentSession(identity)) return;
      setMemoryUploadState(trip.id, memory.id, saveState, saveError, persistRemotely);
    }, identity);
  };
  const processMemoryPhoto = (trip: Trip, memory: Memory) => {
    const identity = sessionIdentity.current;
    if (!identity || !isCurrentSession(identity)) return;
    void prepareMemoryPhoto({ uri: memory.image, width: memory.sourceWidth, height: memory.sourceHeight }).then((prepared) => {
      if (!isCurrentSession(identity)) return;
      const processedMemory: Memory = { ...memory, image: prepared.image, thumbnail: prepared.thumbnail, saveState: 'saving', saveError: undefined, uploadReady: true };
      change((current) => ({ ...current, trips: current.trips.map((item) => item.id !== trip.id ? item : {
        ...item,
        memories: item.memories.map((itemMemory) => itemMemory.id === memory.id ? processedMemory : itemMemory),
      }) }), false);
      console.info(`[Travino memory timing] compress ${memory.id}: ${prepared.compressMs}ms, ${Math.round((prepared.imageBytes ?? 0) / 1024)}KB photo, ${Math.round((prepared.thumbnailBytes ?? 0) / 1024)}KB thumbnail`);
      startMemoryUpload(trip, processedMemory);
    }).catch((error) => {
      if (!isCurrentSession(identity)) return;
      setMemoryUploadState(trip.id, memory.id, 'retry', error instanceof Error ? error.message : 'Could not prepare photo');
    });
  };

  const startProfilePhotoUpload = (uri: string, displayName: string) => {
    const identity = sessionIdentity.current;
    if (!identity || !isCurrentSession(identity)) return;
    enqueueProfilePhotoUpload(uri, displayName, (saveState, uploaded, saveError) => {
      if (!isCurrentSession(identity)) return;
      change((current) => {
        if (current.pendingProfilePhoto !== uri) return current;
        if (saveState === 'saved' && uploaded) return { ...current, profilePhoto: uploaded.publicUrl, pendingProfilePhoto: undefined, profilePhotoState: 'saved', profilePhotoError: undefined };
        return { ...current, profilePhotoState: 'retry', profilePhotoError: saveError || 'Could not save just now' };
      }, saveState === 'saved');
    }, identity);
  };

  useEffect(() => {
    if (!ready) return;
    state.trips.forEach((trip) => trip.memories.forEach((memory) => {
      if ((memory.saveState !== 'saving' && memory.saveState !== 'retry') || resumedMemoryUploads.current.has(memory.id)) return;
      resumedMemoryUploads.current.add(memory.id);
      if (memory.uploadReady) startMemoryUpload(trip, memory);
      else processMemoryPhoto(trip, memory);
    }));
  }, [ready, state.trips]);
  useEffect(() => {
    if (!ready || !state.pendingProfilePhoto || state.profilePhotoState !== 'saving' || resumedProfilePhotoUpload.current) return;
    resumedProfilePhotoUpload.current = true;
    startProfilePhotoUpload(state.pendingProfilePhoto, state.profileName);
  }, [ready, state.pendingProfilePhoto, state.profileName, state.profilePhotoState]);
  const selectedTrip = state.trips.find((trip) => trip.id === state.selectedTripId) ?? state.trips[0];
  const legacyPlus = resolveIsPlus(state.plan, state.planExpiresAt, state.plusDebugEnabled);
  // On native, RevenueCat takes precedence once its cache has been read. The
  // old profile plan remains a compatibility fallback for the first frame and web.
  const currentIsPlus = state.plusDebugEnabled || (isRevenueCatAvailable() ? (revenueCatPlus === true || (revenueCatPlus === undefined && legacyPlus)) : legacyPlus);
  const value = useMemo<Store>(() => ({ ...state, ready, isPlus: currentIsPlus, selectedTrip, refreshSharedTripMembers,
    setSelectedTripId: (id) => change((s) => ({ ...s, selectedTripId: id })), saveProfile: (profileName, profileBio) => change((s) => ({ ...s, profileName, profileBio: profileBio ?? s.profileBio ?? '' })), completeOnboarding: ({ name, age, place, city, country }) => change((s) => ({ ...s, profileName: name, profileAge: age, profilePlace: place, profileCity: city, profileCountry: country, onboarded: true })),
    setProfilePhoto: async (uri) => {
      if (!uri) {
        change((current) => ({ ...current, profilePhoto: undefined, pendingProfilePhoto: undefined, profilePhotoState: undefined, profilePhotoError: undefined }), false);
        const identity = sessionIdentity.current;
        if (!identity || !isCurrentSession(identity)) return;
        enqueueProfilePhotoRemoval((saved) => {
          if (!isCurrentSession(identity)) return;
          if (saved) change((current) => ({ ...current, profilePhoto: undefined, pendingProfilePhoto: undefined, profilePhotoState: undefined, profilePhotoError: undefined }));
        }, identity);
        return;
      }
      resumedProfilePhotoUpload.current = true;
      await stageProfilePhoto(uri);
      startProfilePhotoUpload(uri, state.profileName);
    },
    retryProfilePhoto: () => {
      if (!state.pendingProfilePhoto) return;
      resumedProfilePhotoUpload.current = true;
      change((current) => ({ ...current, profilePhotoState: 'saving', profilePhotoError: undefined }), false);
      startProfilePhotoUpload(state.pendingProfilePhoto, state.profileName);
    },
    setProfileFrame: (profileFrameId) => change((s) => ({ ...s, profileFrameId })), setProfileAccessory: (profileAccessoryId) => change((s) => ({ ...s, profileAccessoryId })),
    setPlan: (plan, planExpiresAt) => { change((s) => ({ ...s, plan, planExpiresAt, premium: plan === 'plus' })); void ensureGuestIdentity().then((user) => user ? syncPlan(user.id, plan, planExpiresAt) : undefined).catch(() => undefined); },
    setPlusDebugEnabled: (enabled) => change((s) => ({ ...s, plusDebugEnabled: enabled })), setTripRemindersEnabled, setTripReminderPreference, setFriendActivityNotificationsEnabled, setTripMemberNotificationsEnabled,
    setPremium: (premium) => { change((s) => ({ ...s, plan: premium ? 'plus' : 'free', premium })); }, markOnboarded: () => change((s) => ({ ...s, onboarded: true })),
    createTrip: (draft) => { if (!canCreateTrip(state.trips, currentIsPlus)) return ''; const id = uid(); change((s) => { if (!canCreateTrip(s.trips, currentIsPlus)) return s; const trip: Trip = { ...draft, id, createdAt: new Date().toISOString(), destinationTimeZone: resolvedDestinationTimeZone(draft.city, draft.country, draft.destinationTimeZone, s.homeTimeZone), coverImage: stockCoverForCountry(draft.country), members: draft.members.filter(Boolean), activities: [], packing: [], wishes: [], memories: [] }; return { ...s, trips: [trip, ...s.trips], selectedTripId: id }; }); return id; },
    joinSharedTrip: (sharedTripId, snapshot) => { const id = uid(); change((s) => {
      const existing = s.trips.find((trip) => trip.sharedTripId === sharedTripId || trip.id === sharedTripId);
      if (existing) return { ...s, selectedTripId: existing.id, trips: s.trips.map((trip) => trip.id === existing.id ? mergeCanonicalTrip({ ...trip, sharedTripId }, snapshot, activeUserId.current) : trip) };
      const trip = joinedTrip(id, sharedTripId, snapshot, activeUserId.current);
      return { ...s, selectedTripId: id, trips: [{ ...trip, destinationTimeZone: resolvedDestinationTimeZone(trip.city, trip.country, undefined, s.homeTimeZone), coverImage: stockCoverForCountry(trip.country) }, ...s.trips] };
    }); },
    updateTrip, setTripCompletionState: (id, completionState) => updateTrip(id, { completionState, completedAt: completionState === 'completed' ? new Date().toISOString() : undefined }), deleteTrip, addMember: (tripId, name, accountId) => { const trip = state.trips.find((item) => item.id === tripId); if (trip && name.trim()) updateTrip(tripId, { members: trip.members.includes(name.trim()) ? trip.members : [...trip.members, name.trim()], memberAccountIds: accountId ? { ...trip.memberAccountIds, [name.trim()]: accountId } : trip.memberAccountIds }); },
    addActivity: (tripId, item) => updateTrip(tripId, { activities: [...(state.trips.find((trip) => trip.id === tripId)?.activities ?? []), { ...item, id: uid(), createdBy: activeUserId.current }].sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`)) }), updateActivity: (tripId, activityId, patch) => updateTrip(tripId, { activities: (state.trips.find((trip) => trip.id === tripId)?.activities ?? []).map((item) => item.id === activityId ? { ...item, ...patch } : item) }), removeActivity: (tripId, activityId) => updateTrip(tripId, { activities: (state.trips.find((trip) => trip.id === tripId)?.activities ?? []).filter((item) => item.id !== activityId) }),
    addPacking: (tripId, item) => updateTrip(tripId, { packing: [...(state.trips.find((trip) => trip.id === tripId)?.packing ?? []), { ...item, id: uid(), done: false, createdBy: activeUserId.current }] }), togglePacking: (tripId, itemId) => {
      const trip = state.trips.find((item) => item.id === tripId);
      if (!trip) return;
      const currentUserId = activeUserId.current;
      const target = trip.packing.find((item) => item.id === itemId);
      if (!target || (target.assignedTo && target.assignedTo !== currentUserId)) return;
      updateTrip(tripId, { packing: trip.packing.map((item) => item.id === itemId ? { ...item, done: !item.done, donePending: uid() } : item) });
    }, removePacking: (tripId, itemId) => updateTrip(tripId, { packing: (state.trips.find((trip) => trip.id === tripId)?.packing ?? []).filter((item) => item.id !== itemId) }),
    restoreActivity: (tripId, item, index) => change(current => ({ ...current, trips: current.trips.map(trip => trip.id === tripId ? { ...trip, activities: restoreItem(trip.activities, item, index) } : trip) })),
    restorePacking: (tripId, item, index) => change(current => ({ ...current, trips: current.trips.map(trip => trip.id === tripId ? { ...trip, packing: restoreItem(trip.packing, item, index) } : trip) })),
    copyPacking: (fromTripId, toTripId, categories) => { const source = state.trips.find((trip) => trip.id === fromTripId); const target = state.trips.find((trip) => trip.id === toTripId); if (source && target) updateTrip(toTripId, { packing: [...target.packing, ...source.packing.filter((item) => categories.includes(item.category)).map((item) => ({ ...item, id: uid(), done: false, donePending: undefined, createdBy: activeUserId.current }))] }); },
    addWish: (tripId, item) => updateTrip(tripId, { wishes: [...(state.trips.find((trip) => trip.id === tripId)?.wishes ?? []), { ...item, id: uid(), voted: false, reactions: {} }] }), toggleWish: (tripId, wishId) => updateTrip(tripId, { wishes: (state.trips.find((trip) => trip.id === tripId)?.wishes ?? []).map((item) => item.id === wishId ? { ...item, voted: !item.voted } : item) }), setWishReaction: (tripId, wishId, voterId, displayName, reaction) => updateTrip(tripId, { wishes: (state.trips.find((trip) => trip.id === tripId)?.wishes ?? []).map((item) => { if (item.id !== wishId) return item; const reactions = { ...(item.reactions ?? {}) }; if (reaction) reactions[voterId] = { displayName, reaction }; else delete reactions[voterId]; return { ...item, reactions }; }) }), removeWish: (tripId, wishId) => updateTrip(tripId, { wishes: (state.trips.find((trip) => trip.id === tripId)?.wishes ?? []).filter((item) => item.id !== wishId) }), moveWishToPlan: (tripId, wishId) => { const wish = state.trips.find((trip) => trip.id === tripId)?.wishes.find((item) => item.id === wishId); if (wish) updateTrip(tripId, { activities: [...(state.trips.find((trip) => trip.id === tripId)?.activities ?? []), { id: uid(), title: wish.name, date: '', startTime: '', location: wish.location, note: wish.note }], wishes: (state.trips.find((trip) => trip.id === tripId)?.wishes ?? []).filter((item) => item.id !== wishId) }); },
    setMemoryCaption: (tripId, memoryId, caption) => {
      const trimmed = caption.slice(0, 180);
      const trip = state.trips.find((item) => item.id === tripId);
      const memory = trip?.memories.find((item) => item.id === memoryId);
      if (!trip || !memory || memory.caption === trimmed) return;
      const updated = { ...memory, caption: trimmed };
      updateTrip(tripId, { memories: trip.memories.map((item) => item.id === memoryId ? updated : item) });
      void ensureGuestIdentity().then((user) => user ? syncMemoryCaption(updated, user.id) : undefined).catch(() => undefined);
    },
    setMemoryLayout: (tripId, memoryId, layout) => {
      const trip = state.trips.find((item) => item.id === tripId);
      if (!trip) return;
      updateTrip(tripId, { memories: trip.memories.map((item) => item.id === memoryId ? { ...item, layout } : item) });
    },
    removeMemory: (tripId, memoryId) => {
      const trip = state.trips.find((item) => item.id === tripId);
      const memory = trip?.memories.find((item) => item.id === memoryId);
      if (!trip || !memory) return;
      updateTrip(tripId, { memories: trip.memories.filter((item) => item.id !== memoryId) });
      void ensureGuestIdentity().then((user) => user ? removeMemoryFromCloud(memory, user.id) : undefined).catch(() => undefined);
    },
    setMemoryBooksPublicByDefault: (isPublic) => {
      change((current) => ({ ...current, memoryBooksPublicByDefault: isPublic }));
      void ensureGuestIdentity().then(async (user) => {
        if (!user) return;
        await syncMemoryBookDefault(user.id, isPublic);
        await syncMemoryBooks(state.trips, isPublic);
      }).catch(() => undefined);
    },
    setTripMemoryBookVisibility: (tripId, visibility) => {
      const nextTrips = state.trips.map((trip) => trip.id === tripId ? { ...trip, memoryBookVisibility: visibility } : trip);
      change((current) => ({ ...current, trips: current.trips.map((trip) => trip.id === tripId ? { ...trip, memoryBookVisibility: visibility } : trip) }));
      void syncMemoryBooks(nextTrips, state.memoryBooksPublicByDefault).catch(() => undefined);
    },
    syncMemoryBookPhotos: () => syncMemoryBooks(state.trips, state.memoryBooksPublicByDefault),
    addPhoto: async (tripId, afterPage) => {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) return 'cancelled';
      const pickedAt = Date.now();
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 0, quality: 1 });
      if (result.canceled) return 'cancelled';
      const trip = state.trips.find((item) => item.id === tripId);
      if (!trip) return 'cancelled';
      const existing = trip?.memories ?? [];
      const plus = currentIsPlus;
      if (!canAddMemoryPhoto(existing.length, result.assets.length, plus)) return 'limit';
      const orderedExisting = [...existing].map((memory, sourceIndex) => ({ memory, sourceIndex })).sort((a, b) => (a.memory.bookPage ?? a.sourceIndex) - (b.memory.bookPage ?? b.sourceIndex) || a.sourceIndex - b.sourceIndex);
      const insertionPage = afterPage ?? Math.max(-1, orderedExisting.length - 1);
      // Add instantly from the picker's local URI. Compression and cloud work
      // start only after the new page is already on screen.
      const addedMemories: Memory[] = result.assets.map((asset, index) => ({
        id: uid(),
        image: asset.uri,
        thumbnail: asset.uri,
        date: new Date().toISOString().slice(0, 10),
        location: trip.city,
        bookPage: insertionPage + index + 1,
        saveState: 'saving',
        uploadReady: false,
        sourceWidth: asset.width,
        sourceHeight: asset.height,
      }));
      const normalizedExisting = orderedExisting.map(({ memory }, index) => ({ ...memory, bookPage: index >= insertionPage + 1 ? index + addedMemories.length : index }));
      updateTripLocally(tripId, { memories: [...normalizedExisting, ...addedMemories] });
      console.info(`[Travino memory timing] pick to display: ${Date.now() - pickedAt}ms for ${addedMemories.length} photo${addedMemories.length === 1 ? '' : 's'}`);

      result.assets.forEach((_, index) => {
        const optimisticMemory = addedMemories[index];
        resumedMemoryUploads.current.add(optimisticMemory.id);
        processMemoryPhoto(trip, optimisticMemory);
      });
      return 'saved';
    },
  }), [currentIsPlus, state, ready, selectedTrip]);
  return <TravelContext.Provider value={value}>{children}</TravelContext.Provider>;
}
export const useTravel = () => { const value = useContext(TravelContext); if (!value) throw new Error('useTravel must be used inside TravelProvider'); return value; };
