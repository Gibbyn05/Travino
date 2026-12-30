export type DeletionPhase = 'preflight' | 'database' | 'storage' | 'auth' | 'completed';

export function claimDecision(existing: { status: string; claimToken?: string | null; claimExpiresAt?: number | null } | null, token: string, now: number) {
  if (existing?.status === 'completed') return 'completed' as const;
  if (existing?.status === 'running' && existing.claimToken !== token && (existing.claimExpiresAt ?? Number.POSITIVE_INFINITY) >= now) return 'busy' as const;
  return 'acquired' as const;
}

export function storagePageOffsets(total: number, pageSize = 1000) {
  const offsets: number[] = [];
  for (let offset = 0; offset < total; offset += pageSize) offsets.push(offset);
  return offsets;
}

export function appleDeletionReady(provider: string | undefined, revocationConfigured: boolean, tokenMaterialAvailable: boolean) {
  return provider !== 'apple' || (revocationConfigured && tokenMaterialAvailable);
}

export function blocksForSharedData(counts: { ownedTrips: number; createdActivities: number; createdPacking: number; createdExpenses: number }) {
  return Object.values(counts).some((count) => count > 0);
}

export function canReportSuccess(authDeleted: boolean, progressRecorded: boolean) {
  return authDeleted && progressRecorded;
}

export async function runDeletionPhases(phases: DeletionPhase[], failAt?: DeletionPhase) {
  for (const phase of phases) {
    if (phase === failAt) return { status: 'failed' as const, phase };
  }
  return { status: 'completed' as const, phase: 'completed' as const };
}
