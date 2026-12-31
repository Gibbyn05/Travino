import { supabase } from './lib/supabase';
import * as Crypto from 'expo-crypto';
import type { Activity, PackingItem, Trip } from './store';

export type SharedTripSnapshot = {
  trip: Record<string, unknown>;
  activities: Array<Record<string, unknown>>;
  packing: Array<Record<string, unknown>>;
  members: Array<{ user_id: string; display_name: string; avatar_url?: string | null; role: string; status: 'active' }>;
};
export type SharedTripMember = { user_id: string; display_name: string; avatar_url?: string | null; role: 'owner' | 'member'; status: 'active' };
export type SharedTripInvite = { id: string; expires_at: string; revoked_at?: string | null; accepted_by?: string | null };
export type SharedTripInviteStatus = Pick<SharedTripInvite, 'expires_at' | 'revoked_at' | 'accepted_by'>;
export type DeliveredTick = { itemId: string; donePending: string };
export type TargetedTripInvite = { id: string; trip_id: string; trip_title: string; inviter_id: string; inviter_name: string; expires_at: string };

function safeMember(row: any): SharedTripMember | null {
  const userId = typeof row?.user_id === 'string' && row.user_id.trim() ? row.user_id : null;
  if (!userId) return null;
  const displayName = String(row?.display_name ?? '').trim() || 'Traveler';
  const avatarUrl = typeof row?.avatar_url === 'string' && row.avatar_url.trim() ? row.avatar_url : null;
  return { user_id: userId, display_name: displayName, avatar_url: avatarUrl, role: row?.role === 'owner' ? 'owner' : 'member', status: 'active' };
}

function optionalTripDate(value: unknown, fallback?: string): string {
  if (value === null || value === undefined || value === '') return fallback || '';
  const text = String(value);
  return text === 'undefined' || text === 'null' ? (fallback || '') : text;
}

export function mergeCanonicalTrip(trip: Trip, snapshot: SharedTripSnapshot, currentUserId?: string): Trip {
  const sharedMembers = snapshot.members
    .filter((member) => typeof member.user_id === 'string' && member.user_id.trim())
    .map((member) => ({
      accountId: member.user_id,
      displayName: String(member.display_name || 'Traveler').trim() || 'Traveler',
      avatarUrl: member.avatar_url,
      role: member.role === 'owner' ? 'owner' as const : 'member' as const,
    }));
  const memberById = new Map(sharedMembers.map((member) => [member.accountId, member.displayName]));
  const remoteActivities = snapshot.activities.map((activity, index) => ({
    ...(activity as Activity),
    id: String(activity.id || `remote-activity-${index}`),
    title: String(activity.title || 'Activity'),
    date: String(activity.date || ''),
    startTime: String(activity.startTime || ''),
    createdBy: typeof activity.createdBy === 'string' ? activity.createdBy : undefined,
  })) as Activity[];
  const remoteActivityIds = new Set(remoteActivities.map((activity) => activity.id));
  const localActivities = currentUserId
    ? trip.activities.filter((activity) => activity.createdBy === currentUserId && !remoteActivityIds.has(activity.id))
    : [];
  // A tick the server has not confirmed yet must survive a refresh.
  const pendingTicks = new Map(trip.packing.filter((item) => item.donePending).map((item) => [item.id, item]));
  const remotePacking = snapshot.packing.map((item, index) => ({
    id: String(item.id || `remote-packing-${index}`),
    title: String(item.title || 'Item'),
    category: String(item.category || 'Other'),
    done: pendingTicks.get(String(item.id))?.done ?? Boolean(item.completed),
    donePending: pendingTicks.get(String(item.id))?.donePending,
    visibility: item.visibility === 'shared' ? 'shared' as const : 'private' as const,
    assignedTo: typeof item.assigned_to === 'string' ? item.assigned_to : undefined,
    person: typeof item.assigned_to === 'string' ? memberById.get(item.assigned_to) : undefined,
    createdBy: typeof item.created_by === 'string' ? item.created_by : undefined,
  }));
  const remotePackingIds = new Set(remotePacking.map((item) => item.id));
  const localPrivatePacking = currentUserId
    ? trip.packing.filter((item) => item.visibility === 'private' && item.createdBy === currentUserId && !remotePackingIds.has(item.id))
    : [];
  return {
    ...trip,
    title: String(snapshot.trip.title || trip.title),
    city: String(snapshot.trip.city || trip.city),
    country: String(snapshot.trip.country || trip.country),
    startDate: optionalTripDate(snapshot.trip.start_date, trip.startDate),
    endDate: optionalTripDate(snapshot.trip.end_date, trip.endDate),
    activities: [...remoteActivities, ...localActivities],
    sharedMembers,
    members: sharedMembers.map((member) => member.displayName),
    packing: [...remotePacking, ...localPrivatePacking],
  };
}

/** Builds the local copy of a trip the user just joined. The owner's private payload is never used. */
export function joinedTrip(localId: string, sharedTripId: string, snapshot: SharedTripSnapshot, userId?: string): Trip {
  return mergeCanonicalTrip({ id: localId, sharedTripId, title: 'Shared trip', city: '', country: '', startDate: '', endDate: '', createdAt: new Date().toISOString(), members: [], activities: [], packing: [], wishes: [], memories: [] }, snapshot, userId);
}

/** Returns the ticks the server now has, so the caller can stop resending them. */
export async function syncCanonicalTrip(trip: Trip, userId: string): Promise<DeliveredTick[]> {
  if (!supabase) return [];
  const canonicalId = trip.sharedTripId || trip.id;
  const isLocalOwnerTrip = !trip.sharedTripId;
  if (isLocalOwnerTrip) {
    const canonicalTrip = {
      id: canonicalId, owner_id: userId, title: trip.title, city: trip.city, country: trip.country,
      start_date: trip.startDate || null, end_date: trip.endDate || null, payload: trip,
      updated_at: new Date().toISOString(),
    };
    const { error: insertError } = await supabase.from('shared_trips').insert(canonicalTrip);
    const tripError = insertError?.code === '23505'
      ? (await supabase.from('shared_trips').update(canonicalTrip).eq('id', canonicalId).eq('owner_id', userId)).error
      : insertError;
    if (tripError) throw tripError;
    const { error: memberError } = await supabase.from('shared_trip_members').upsert({ trip_id: canonicalId, user_id: userId, role: 'owner', status: 'active' }, { onConflict: 'trip_id,user_id' });
    if (memberError) throw memberError;
  } else if (trip.sharedMembers?.some((member) => member.accountId === userId && member.role === 'owner')) {
    // Otherwise the next refresh would undo the owner's new title or dates.
    const { error } = await supabase.from('shared_trips').update({
      title: trip.title, city: trip.city, country: trip.country,
      start_date: trip.startDate || null, end_date: trip.endDate || null, updated_at: new Date().toISOString(),
    }).eq('id', canonicalId).eq('owner_id', userId);
    if (error) throw error;
  }
  const activities = (trip.activities ?? [])
    .filter((activity: Activity) => isLocalOwnerTrip || activity.createdBy === userId)
    .map((activity: Activity) => ({ id: activity.id, trip_id: canonicalId, payload: activity, created_by: activity.createdBy || userId, updated_at: new Date().toISOString(), deleted_at: null }));
  if (activities.length) {
    const { error } = await supabase.from('shared_trip_activities').upsert(activities, { onConflict: 'id' });
    if (error) throw error;
  }
  // Only send what this user changed. Sending the whole list would be rejected
  // for items other members created, and could undo what they have packed.
  const { data: existingPacking, error: existingPackingError } = await supabase.from('shared_trip_packing_items').select('id,created_by,completed,visibility').eq('trip_id', canonicalId).is('deleted_at', null);
  if (existingPackingError) throw existingPackingError;
  const existingById = new Map((existingPacking ?? []).map((row) => [String(row.id), row]));
  const newPacking = (trip.packing ?? [])
    .filter((item: PackingItem) => !existingById.has(item.id) && (item.createdBy === userId || (!item.createdBy && isLocalOwnerTrip)))
    .map((item: PackingItem) => ({ id: item.id, trip_id: canonicalId, title: item.title, category: item.category, completed: item.done, visibility: item.visibility || 'private', assigned_to: item.assignedTo || null, created_by: userId, updated_at: new Date().toISOString(), deleted_at: null }));
  if (newPacking.length) {
    const { error } = await supabase.from('shared_trip_packing_items').upsert(newPacking, { onConflict: 'id' });
    if (error) throw error;
  }
  const newPackingIds = new Set(newPacking.map((item) => item.id));
  const deliveredTicks: DeliveredTick[] = [];
  let rejectedTick: unknown;
  for (const item of trip.packing ?? []) {
    const row = existingById.get(item.id);
    if (row && Boolean(row.completed) !== item.done) {
      const ownPrivateItem = row.visibility === 'private' && row.created_by === userId;
      if (!item.donePending && !ownPrivateItem) continue;
      const { error } = await supabase.from('shared_trip_packing_items').update({ completed: item.done, updated_at: new Date().toISOString() }).eq('id', item.id).eq('trip_id', canonicalId);
      if (error) { rejectedTick = rejectedTick || error; continue; }
    }
    if (item.donePending && (row || newPackingIds.has(item.id))) deliveredTicks.push({ itemId: item.id, donePending: item.donePending });
  }
  const currentPackingIds = new Set((trip.packing ?? []).map((item) => item.id));
  const removedOwnedIds = (existingPacking ?? []).filter((row) => !currentPackingIds.has(String(row.id)) && row.created_by === userId).map((row) => String(row.id));
  if (removedOwnedIds.length) {
    const { error } = await supabase.from('shared_trip_packing_items').delete().in('id', removedOwnedIds);
    if (error) throw error;
  }
  if (rejectedTick) throw rejectedTick;
  return deliveredTicks;
}

export async function readCanonicalTrip(tripId: string): Promise<SharedTripSnapshot | null> {
  if (!supabase) return null;
  const [tripResult, activityResult, packingResult, memberResult] = await Promise.all([
    supabase.from('shared_trips').select('*').eq('id', tripId).maybeSingle(),
    supabase.from('shared_trip_activities').select('id,payload').eq('trip_id', tripId).is('deleted_at', null).order('updated_at', { ascending: true }),
    supabase.from('shared_trip_packing_items').select('id,title,category,completed,visibility,assigned_to,created_by').eq('trip_id', tripId).is('deleted_at', null).order('updated_at', { ascending: true }),
    supabase.rpc('list_shared_trip_members', { p_trip_id: tripId }),
  ]);
  if (tripResult.error || activityResult.error || packingResult.error || memberResult.error || !tripResult.data) return null;
  return { trip: tripResult.data, activities: (activityResult.data ?? []).map((row) => row.payload as Record<string, unknown>), packing: (packingResult.data ?? []) as Array<Record<string, unknown>>, members: (memberResult.data ?? []).map((row: any) => safeMember(row)).filter((member: SharedTripMember | null): member is SharedTripMember => Boolean(member)) };
}

export async function createSharedTripInvite(tripId: string, token: string, expiresAt: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('create_shared_trip_invite', { p_trip_id: tripId, p_token: token, p_expires_at: expiresAt });
  if (error) throw error;
  return data as { trip_id: string; expires_at: string };
}

export async function acceptSharedTripInvite(token: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('accept_shared_trip_invite', { p_token: token });
  if (error) throw error;
  return data as { trip_id: string };
}

export async function revokeSharedTripInvite(inviteId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('revoke_shared_trip_invite', { p_invite_id: inviteId });
  if (error) throw error;
}

export async function removeSharedTripMember(tripId: string, userId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('remove_shared_trip_member', { p_trip_id: tripId, p_user_id: userId });
  if (error) throw error;
}

export async function respondToSharedTripMemberInvite(inviteId: string, accept: boolean) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('respond_to_shared_trip_member_invite', { p_invite_id: inviteId, p_accept: accept });
  if (error) throw error;
  return data as { trip_id: string; status: 'accepted' | 'declined' };
}

export async function revokeSharedTripMemberInvite(inviteId: string) {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { error } = await supabase.rpc('revoke_shared_trip_member_invite', { p_invite_id: inviteId });
  if (error) throw error;
}

export async function listMySharedTripMemberInvites(): Promise<TargetedTripInvite[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('list_my_shared_trip_member_invites');
  if (error) throw error;
  return (data || []) as TargetedTripInvite[];
}

export async function listSharedTripMembers(tripId: string): Promise<SharedTripMember[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.rpc('list_shared_trip_members', { p_trip_id: tripId });
  if (error) throw error;
  return (data || []).map((row: any) => safeMember(row)).filter((member: SharedTripMember | null): member is SharedTripMember => Boolean(member));
}

export async function listSharedTripInvites(tripId: string): Promise<SharedTripInvite[]> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const { data, error } = await supabase.from('shared_trip_invites').select('id,expires_at,revoked_at,accepted_by').eq('trip_id', tripId).order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []) as SharedTripInvite[];
}

/** Re-checks a cached invite without ever exposing the token hash to the client. */
export async function getSharedTripInviteStatus(token: string): Promise<SharedTripInviteStatus | null> {
  if (!supabase) throw new Error('Supabase is not configured.');
  const tokenHash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, token);
  const { data, error } = await supabase
    .from('shared_trip_invites')
    .select('expires_at,revoked_at,accepted_by')
    .eq('token_hash', tokenHash)
    .maybeSingle();
  if (error) throw error;
  return data as SharedTripInviteStatus | null;
}
