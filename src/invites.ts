import type { Trip } from './store';

/** Canonical public host for invite links. Preview hosts may require Vercel auth. */
export const PUBLIC_APP_URL = 'https://travino.site';

export type InviteTrip = Pick<Trip, 'title' | 'city' | 'country' | 'startDate' | 'endDate' | 'members' | 'coverImage' | 'wishes'> & { ownerId?: string };

export function invitePayload(trip: Trip, ownerId?: string) {
  const data: InviteTrip & { version: 1 } = {
    version: 1,
    title: trip.title,
    city: trip.city,
    country: trip.country,
    startDate: trip.startDate,
    endDate: trip.endDate,
    members: trip.members,
    coverImage: trip.coverImage,
    wishes: trip.wishes,
    ownerId,
  };
  return encodeURIComponent(JSON.stringify(data));
}

export function readInvite(raw?: string | string[]) {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  try {
    const data = JSON.parse(value.includes('%') ? decodeURIComponent(value) : value) as Partial<InviteTrip & { version: number }>;
    if (data.version !== 1 || !data.title || !data.city || !data.country || typeof data.startDate !== 'string' || typeof data.endDate !== 'string') return null;
    return { title: data.title, city: data.city, country: data.country, startDate: data.startDate, endDate: data.endDate, members: Array.isArray(data.members) ? data.members.filter(Boolean) : [], coverImage: data.coverImage, wishes: Array.isArray(data.wishes) ? data.wishes : [], ownerId: typeof data.ownerId === 'string' ? data.ownerId : undefined } as InviteTrip;
  } catch { return null; }
}

export function inviteUrl(trip: Trip, ownerId?: string) {
  return `${PUBLIC_APP_URL}/join/${encodeURIComponent(trip.id)}?invite=${invitePayload(trip, ownerId)}`;
}
