export type RecoveryState = 'idle' | 'intent' | 'validated' | 'failed';

let state: RecoveryState = 'idle';
let recoveryUserId: string | null = null;

/** Records that the reset route is handling a link, without treating it as auth. */
export function beginRecoveryIntent() {
  state = 'intent';
  recoveryUserId = null;
}

/** Marks recovery only after Supabase has validated and established a session. */
export function markRecoverySession(userId: string | null | undefined) {
  if (!userId) return false;
  state = 'validated';
  recoveryUserId = userId;
  return true;
}

export function markRecoveryFailed() {
  state = 'failed';
  recoveryUserId = null;
}

export function clearRecoveryState() {
  state = 'idle';
  recoveryUserId = null;
}

export function recoveryState() {
  return state;
}

export function isRecoveryActive() {
  return state === 'intent' || state === 'validated';
}

export function isValidatedRecoveryFor(userId: string | null | undefined) {
  return state === 'validated' && Boolean(userId) && recoveryUserId === userId;
}

/** A reset route must remain visible while its session is hydrating. */
export function shouldRedirectToOnboarding(pathname: string, canEnter: boolean, recoveryActive: boolean) {
  return canEnter && pathname === '/auth' && !recoveryActive;
}

export function resetRecoveryStateForTests() {
  clearRecoveryState();
}
