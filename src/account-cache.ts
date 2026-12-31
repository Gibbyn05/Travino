export const LEGACY_CACHE_KEYS = ['@travino/state-v2', '@reisefolge/state-v2'];
export const QUARANTINE_KEY = '@travino/state-v2-quarantine-v1';

export async function readOwnedScopedCache(storage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<void> }, scopedKey: string) {
  const scoped = await storage.getItem(scopedKey);
  if (scoped) return { value: scoped, quarantined: false };
  let hasLegacy = false;
  for (const key of LEGACY_CACHE_KEYS) {
    if (await storage.getItem(key)) { hasLegacy = true; break; }
  }
  if (hasLegacy) await storage.setItem(QUARANTINE_KEY, JSON.stringify({ available: true }));
  return { value: null, quarantined: hasLegacy };
}
