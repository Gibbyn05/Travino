export type TravinoPlan = 'free' | 'plus';

export const TRAVINO_PRO_ENTITLEMENT = 'travino_pro';

export type PlusStyle =
  | 'default'
  | 'paper'
  | 'cover'
  | 'stamp'
  | 'frameColor'
  | 'accessory'
  | 'animatedFrame'
  | 'pdfExport';

export type EntitlementLimits = {
  maxActiveTrips: number;
  maxMemoryPhotos: number;
};

export const FREE_LIMITS: EntitlementLimits = Object.freeze({ maxActiveTrips: 1, maxMemoryPhotos: 20 });
export const PLUS_LIMITS: EntitlementLimits = Object.freeze({ maxActiveTrips: Number.POSITIVE_INFINITY, maxMemoryPhotos: Number.POSITIVE_INFINITY });

const startOfToday = (now = new Date()) => {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
};

const tripEnd = (value?: string) => {
  if (!value) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
};

export function isPlus(plan: TravinoPlan | boolean | undefined, planExpiresAt?: string | null, debugOverride = false, now = new Date()) {
  if (debugOverride) return true;
  if (plan !== 'plus' && plan !== true) return false;
  if (!planExpiresAt) return true;
  const expires = new Date(planExpiresAt).getTime();
  return Number.isNaN(expires) || expires > now.getTime();
}

/** RevenueCat is the authoritative source when customer information is available. */
export function isPlusFromCustomerInfo(customerInfo: { entitlements?: { active?: Record<string, unknown> } } | null | undefined) {
  return Boolean(customerInfo?.entitlements?.active?.[TRAVINO_PRO_ENTITLEMENT]);
}

export const isPro = isPlus;

export function limits(plus: boolean): EntitlementLimits {
  return plus ? PLUS_LIMITS : FREE_LIMITS;
}

export function isActiveTrip(trip: { completionState?: string; endDate?: string }, now = new Date()) {
  if (trip.completionState === 'completed' || trip.completionState === 'cancelled') return false;
  const end = tripEnd(trip.endDate);
  return end === null || end >= startOfToday(now);
}

export function canCreateTrip(trips: Array<{ completionState?: string; endDate?: string }>, plus: boolean, now = new Date()) {
  if (plus) return true;
  return trips.filter((trip) => isActiveTrip(trip, now)).length < limits(false).maxActiveTrips;
}

export function canAddMemoryPhoto(existingCount: number, additionalCount = 1, plus: boolean) {
  if (plus) return true;
  const current = Math.max(0, Math.floor(existingCount));
  const added = Math.max(0, Math.floor(additionalCount));
  return current + added <= limits(false).maxMemoryPhotos;
}

export function canUseStyle(style: PlusStyle, plus: boolean) {
  return plus || style === 'default';
}

