export type SessionUser = {
  id: string;
  is_anonymous?: boolean;
  app_metadata?: Record<string, unknown>;
};

export const TRAVINO_STATE_KEY = '@travino/state-v2';

export function isAnonymousUser(user: SessionUser | null | undefined) {
  return Boolean(user?.is_anonymous || user?.app_metadata?.provider === 'anonymous');
}

export function canEnterApp(user: SessionUser | null | undefined) {
  return Boolean(user && !isAnonymousUser(user));
}

export function accountStateKey(userId: string) {
  return `${TRAVINO_STATE_KEY}:${userId}`;
}
