import { Platform } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import storage from './persistent-storage';
import type { CustomerInfo, CustomerInfoUpdateListener, PurchasesOfferings, PurchasesPackage } from 'react-native-purchases';

export const REVENUECAT_ENTITLEMENT_ID = 'travino_pro';
export type RevenueCatPackageId = 'monthly' | 'yearly' | 'lifetime';

// Public SDK keys are safe to ship in a client, but keep them in config rather
// than in a screen. This is the live iOS public key for the Travino Pro app.
// TODO: set the matching Android public key before shipping Android builds.
const IOS_PUBLIC_KEY = 'appl_MXBUVhXYNQGgeElcgbYAVLwtTTU';
export const REVENUECAT_IOS_API_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_API_KEY
  ?? process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY
  ?? IOS_PUBLIC_KEY;
export const REVENUECAT_ANDROID_API_KEY = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY
  ?? '';

const CACHE_KEY = '@travino/revenuecat-entitlement-v1';
let purchasesModule: typeof import('react-native-purchases') | null = null;
let configured = false;

function logRevenueCatFailure(context: string, error: unknown) {
  if (!__DEV__) return;
  const value = error as { code?: unknown; underlyingErrorMessage?: unknown; message?: unknown } | null;
  const sanitize = (input: unknown) => String(input ?? '').replace(/https?:\/\/\S+/gi, '[url]').replace(/[\r\n]+/g, ' ').slice(0, 180);
  console.error(`[RevenueCat] ${context}`, { code: sanitize(value?.code), underlyingErrorMessage: sanitize(value?.underlyingErrorMessage), message: sanitize(value?.message) });
}

function logRevenueCatOfferingDiagnostics(offerings: PurchasesOfferings) {
  if (!__DEV__) return;
  const packages = offerings.current?.availablePackages ?? [];
  const key = apiKeyForPlatform();
  const keyType = key.startsWith('test_') ? 'test-store' : key.startsWith('appl_') ? 'production-ios' : 'configured-key';
  console.info('[RevenueCat] offerings loaded', {
    keyType,
    packageIdentifiers: packages.map((item) => item.identifier).slice(0, 12),
    productIdentifiers: packages.map((item) => item.product.identifier).slice(0, 12),
  });
}

function getPurchasesModule() {
  if (Platform.OS === 'web') return null;
  // Expo Go includes the JS package but does not expose the native store. Do
  // not call configure with a live App Store key there. Purchases run in an
  // EAS development/preview build instead.
  if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) return null;
  if (!purchasesModule) {
    // RevenueCat is a native module and must never be loaded by the web build.
    purchasesModule = require('react-native-purchases') as typeof import('react-native-purchases');
  }
  return purchasesModule;
}

function apiKeyForPlatform() {
  return Platform.OS === 'ios' ? REVENUECAT_IOS_API_KEY : REVENUECAT_ANDROID_API_KEY;
}

export function configureRevenueCat() {
  const module = getPurchasesModule();
  const apiKey = apiKeyForPlatform();
  if (!module || !apiKey) return false;
  if (configured) return true;
  try {
    module.default.configure({ apiKey } as Parameters<typeof module.default.configure>[0]);
    configured = true;
    return true;
  } catch (error) {
    logRevenueCatFailure('configure failed', error);
    return false;
  }
}

export function isRevenueCatAvailable() {
  return Platform.OS !== 'web' && Boolean(getPurchasesModule()) && Boolean(apiKeyForPlatform());
}

export function hasRevenueCatEntitlement(customerInfo: CustomerInfo | null | undefined) {
  return Boolean(customerInfo?.entitlements?.active?.[REVENUECAT_ENTITLEMENT_ID]);
}

export async function readCachedRevenueCatEntitlement() {
  if (typeof cachedPlus === 'boolean') return cachedPlus;
  try {
    const raw = await storage.getItem(CACHE_KEY);
    cachedPlus = raw ? Boolean((JSON.parse(raw) as { isPlus?: boolean }).isPlus) : false;
  } catch {
    cachedPlus = false;
  }
  return cachedPlus;
}

async function cacheEntitlement(customerInfo: CustomerInfo) {
  cachedPlus = hasRevenueCatEntitlement(customerInfo);
  await storage.setItem(CACHE_KEY, JSON.stringify({ isPlus: cachedPlus, updatedAt: new Date().toISOString() })).catch(() => undefined);
  return cachedPlus;
}

let cachedPlus: boolean | undefined;

export function addRevenueCatCustomerInfoListener(listener: CustomerInfoUpdateListener) {
  const module = getPurchasesModule();
  if (!module || !configureRevenueCat()) return () => undefined;
  const wrappedListener: CustomerInfoUpdateListener = (customerInfo) => {
    void cacheEntitlement(customerInfo);
    listener(customerInfo);
  };
  module.default.addCustomerInfoUpdateListener(wrappedListener);
  return () => { module.default.removeCustomerInfoUpdateListener(wrappedListener); };
}

export async function refreshRevenueCatCustomerInfo() {
  const module = getPurchasesModule();
  if (!module || !configureRevenueCat()) return null;
  try {
    const customerInfo = await module.default.getCustomerInfo();
    await cacheEntitlement(customerInfo);
    return customerInfo;
  } catch {
    return null;
  }
}

export async function logInRevenueCat(userId: string) {
  const module = getPurchasesModule();
  if (!module || !userId || !configureRevenueCat()) return null;
  try {
    const result = await module.default.logIn(userId);
    await cacheEntitlement(result.customerInfo);
    return result.customerInfo;
  } catch {
    return null;
  }
}

export async function logOutRevenueCat() {
  const module = getPurchasesModule();
  if (!module || !configureRevenueCat()) return null;
  try {
    const customerInfo = await module.default.logOut();
    await cacheEntitlement(customerInfo);
    return customerInfo;
  } catch {
    return null;
  }
}

export async function getRevenueCatOfferings(): Promise<PurchasesOfferings | null> {
  const module = getPurchasesModule();
  if (!module || !configureRevenueCat()) return null;
  try {
    const offerings = await module.default.getOfferings();
    logRevenueCatOfferingDiagnostics(offerings);
    return offerings;
  } catch (error) {
    logRevenueCatFailure('getOfferings failed', error);
    return null;
  }
}

export function packageForId(packages: PurchasesPackage[], id: RevenueCatPackageId) {
  const wantedType = id === 'monthly' ? 'MONTHLY' : id === 'yearly' ? 'ANNUAL' : 'LIFETIME';
  return packages.find((item) => item.identifier === id || item.identifier.endsWith(`_${id}`) || item.packageType === wantedType);
}

export type RevenueCatPurchaseResult =
  | { status: 'purchased'; customerInfo: CustomerInfo }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

function isCancelled(error: unknown, module: typeof import('react-native-purchases')) {
  const value = error as { code?: string; userCancelled?: boolean } | null;
  const cancelledCode = module.PURCHASES_ERROR_CODE?.PURCHASE_CANCELLED_ERROR ?? module.default.PURCHASES_ERROR_CODE?.PURCHASE_CANCELLED_ERROR ?? '1';
  return value?.userCancelled === true || value?.code === cancelledCode || value?.code === '1';
}

export async function purchaseRevenueCatPackage(aPackage: PurchasesPackage): Promise<RevenueCatPurchaseResult> {
  const module = getPurchasesModule();
  if (!module || !configureRevenueCat()) return { status: 'error', message: 'Purchases are not configured for this platform yet.' };
  try {
    const result = await module.default.purchasePackage(aPackage);
    await cacheEntitlement(result.customerInfo);
    return { status: 'purchased', customerInfo: result.customerInfo };
  } catch (error) {
    if (isCancelled(error, module)) return { status: 'cancelled' };
    return { status: 'error', message: error instanceof Error ? error.message : 'The purchase could not be completed.' };
  }
}

export async function restoreRevenueCatPurchases(): Promise<RevenueCatPurchaseResult> {
  const module = getPurchasesModule();
  if (!module || !configureRevenueCat()) return { status: 'error', message: 'Purchases are not configured for this platform yet.' };
  try {
    const customerInfo = await module.default.restorePurchases();
    await cacheEntitlement(customerInfo);
    return { status: 'purchased', customerInfo };
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : 'Purchases could not be restored.' };
  }
}
