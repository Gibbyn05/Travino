import test from 'node:test';
import assert from 'node:assert/strict';
import { activateSession, applyAuthEvent, currentSessionIdentity, invalidateSession, isCurrentSession, runIdentityBound } from '../src/session-lifecycle.ts';
import { readOwnedScopedCache, QUARANTINE_KEY } from '../src/account-cache.ts';

test('unknown legacy cache is quarantined and never loaded for anonymous or permanent users', async () => {
  const values = new Map([['@travino/state-v2', '{"profileName":"unknown"}']]);
  const writes = [];
  const storage = { getItem: async (key) => values.get(key) ?? null, setItem: async (key, value) => { writes.push([key, value]); values.set(key, value); } };
  const anonymous = await readOwnedScopedCache(storage, '@travino/state-v2:anonymous-a');
  const permanent = await readOwnedScopedCache(storage, '@travino/state-v2:account-b');
  assert.equal(anonymous.value, null);
  assert.equal(permanent.value, null);
  assert.equal(anonymous.quarantined, true);
  assert.equal(writes[0][0], QUARANTINE_KEY);
  assert.equal(values.get('@travino/state-v2'), '{"profileName":"unknown"}');
});

test('same scoped cache survives a same-ID guest upgrade', async () => {
  const values = new Map([['@travino/state-v2:guest-a', 'owned']]);
  const storage = { getItem: async (key) => values.get(key) ?? null, setItem: async () => undefined };
  assert.equal((await readOwnedScopedCache(storage, '@travino/state-v2:guest-a')).value, 'owned');
});

test('A to B and A to A transitions invalidate old generations', async () => {
  const a = activateSession('a');
  assert.equal(isCurrentSession(a), true);
  applyAuthEvent('SIGNED_OUT', null);
  const b = activateSession('b');
  assert.equal(isCurrentSession(a), false);
  assert.equal(isCurrentSession(b), true);
  applyAuthEvent('SIGNED_OUT', null);
  const aAgain = activateSession('a');
  assert.equal(isCurrentSession(a), false);
  assert.equal(isCurrentSession(aAgain), true);
});

test('repeated sign-in and token refresh for one session preserve its generation', () => {
  const first = activateSession('same');
  const repeated = applyAuthEvent('SIGNED_IN', { user: { id: 'same' } }).identity;
  const refreshed = applyAuthEvent('TOKEN_REFRESHED', { user: { id: 'same' } }).identity;
  assert.equal(repeated?.generation, first?.generation);
  assert.equal(refreshed?.generation, first?.generation);
});

test('identity-bound completion rejects stale queued work', async () => {
  const a = activateSession('queue-a');
  const deferred = new Promise((resolve) => setTimeout(() => resolve('sent'), 0));
  const pending = runIdentityBound(a, async () => deferred);
  invalidateSession();
  await assert.rejects(pending, /Session changed/);
});
