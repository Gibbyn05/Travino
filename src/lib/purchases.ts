import type { PurchasesPackage } from 'react-native-purchases';
import { hasRevenueCatEntitlement, purchaseRevenueCatPackage, restoreRevenueCatPurchases } from './revenuecat';

export type PremiumPlanId = 'monthly' | 'yearly' | 'lifetime';

export const TRIAL_DAYS = 7;
export const TRIAL_REMINDER_DAY = 5;

export type PremiumPlan = {
  id: PremiumPlanId;
  storeProductId: string;
  label: string;
  popular?: boolean;
};

// RevenueCat offerings are authoritative for the product and localized price.
// These IDs document the intended store products; package matching also uses
// RevenueCat's package type so the store product ID can differ per platform.
export const PREMIUM_PLANS: Record<PremiumPlanId, PremiumPlan> = {
  monthly: { id: 'monthly', storeProductId: 'travino_pro_monthly', label: '1 Month' },
  yearly: { id: 'yearly', storeProductId: 'travino_pro_yearly', label: '12 Months', popular: true },
  lifetime: { id: 'lifetime', storeProductId: 'travino_pro_lifetime', label: 'Lifetime' },
};

export type PurchaseResult =
  | { status: 'purchased'; isPlus: boolean }
  | { status: 'cancelled' }
  | { status: 'unavailable'; reason: string }
  | { status: 'error'; reason: string };

export async function purchasePremium(_plan: PremiumPlan, aPackage?: PurchasesPackage): Promise<PurchaseResult> {
  if (!aPackage) return { status: 'unavailable', reason: 'This plan could not be loaded right now.' };
  const result = await purchaseRevenueCatPackage(aPackage);
  if (result.status === 'purchased') return { status: 'purchased', isPlus: hasRevenueCatEntitlement(result.customerInfo) };
  if (result.status === 'cancelled') return result;
  return { status: 'error', reason: result.message };
}

export async function restorePremiumPurchases(): Promise<PurchaseResult> {
  const result = await restoreRevenueCatPurchases();
  if (result.status === 'purchased') return { status: 'purchased', isPlus: hasRevenueCatEntitlement(result.customerInfo) };
  if (result.status === 'cancelled') return result;
  return { status: 'error', reason: result.message };
}
