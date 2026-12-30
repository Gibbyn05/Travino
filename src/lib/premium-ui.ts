import type { PremiumPlanId } from './purchases';

export type PremiumOfferingsPhase = 'loading' | 'ready' | 'empty' | 'error' | 'unsupported';

export function premiumFreeRoute(after?: string | string[]) {
  const value = Array.isArray(after) ? after[0] : after;
  return value === 'new-trip' ? '/new-trip' : '/(tabs)';
}

export function premiumOfferingsPhase(
  platform: string,
  loading: boolean,
  error: string | undefined,
  packages: Partial<Record<PremiumPlanId, unknown>>,
): PremiumOfferingsPhase {
  if (platform === 'web') return 'unsupported';
  if (loading) return 'loading';
  if (error) return 'error';
  return Object.values(packages).some(Boolean) ? 'ready' : 'empty';
}
