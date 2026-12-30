export type AccountDeletionPhase = 'idle' | 'confirming' | 'deleting' | 'failed' | 'deleted';

export function canStartAccountDeletion(enabled: boolean, phase: AccountDeletionPhase, confirmed = false) {
  return enabled && confirmed && (phase === 'idle' || phase === 'failed');
}

export function accountDeletionConfirmed(data: unknown, error: unknown) {
  return !error && Boolean(data && typeof data === 'object' && (data as { ok?: unknown }).ok === true);
}

export function accountDeletionPhaseAfterResponse(data: unknown, error: unknown): AccountDeletionPhase {
  return accountDeletionConfirmed(data, error) ? 'deleted' : 'failed';
}
