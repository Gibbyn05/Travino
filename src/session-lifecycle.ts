export type SessionIdentity = { userId: string; generation: number };
type SessionLike = { user?: { id?: string } | null } | null | undefined;

let current: SessionIdentity | null = null;
let nextGeneration = 0;

export function activateSession(userId: string | null | undefined): SessionIdentity | null {
  if (!userId) return null;
  if (current?.userId === userId) return current;
  current = { userId, generation: ++nextGeneration };
  return current;
}

export function invalidateSession(): number {
  current = null;
  return ++nextGeneration;
}

export function applyAuthEvent(event: string, session: SessionLike): { identity: SessionIdentity | null; transitioned: boolean } {
  if (event === 'SIGNED_OUT') {
    const transitioned = current !== null;
    invalidateSession();
    return { identity: null, transitioned };
  }
  if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'PASSWORD_RECOVERY') {
    if (!session?.user?.id) {
      if (event === 'INITIAL_SESSION' && current) invalidateSession();
      return { identity: current, transitioned: false };
    }
    const previous = current;
    const identity = activateSession(session?.user?.id);
    return { identity, transitioned: Boolean(identity && (!previous || previous.userId !== identity.userId || previous.generation !== identity.generation)) };
  }
  if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
    if (!session?.user?.id) {
      invalidateSession();
      return { identity: null, transitioned: true };
    }
    const identity = session?.user?.id ? activateSession(session.user.id) : current;
    return { identity, transitioned: false };
  }
  return { identity: current, transitioned: false };
}

export function currentSessionIdentity() {
  return current;
}

export function isCurrentSession(identity: SessionIdentity | null | undefined) {
  return Boolean(identity && current && identity.userId === current.userId && identity.generation === current.generation);
}

export async function runIdentityBound<T>(identity: SessionIdentity | null | undefined, work: () => Promise<T>): Promise<T> {
  if (!isCurrentSession(identity)) throw new Error('Session changed before this operation could start. Please try again.');
  const result = await work();
  if (!isCurrentSession(identity)) throw new Error('Session changed while this operation was running. Please try again.');
  return result;
}
