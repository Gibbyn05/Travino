import test from 'node:test';
import assert from 'node:assert/strict';
import { formatAppleDisplayName, runAppleAuth } from '../src/apple-auth-flow.ts';

function deps(overrides = {}) {
  const calls = [];
  return {
    calls,
    isAvailable: async () => true,
    createNonce: () => 'raw-nonce',
    hashNonce: async (nonce) => `hashed:${nonce}`,
    signIn: async (options) => { calls.push(['signIn', options]); return { identityToken: 'id-token', fullName: { givenName: 'Fredrik', familyName: 'Nerland' } }; },
    signInWithIdToken: async (token, nonce) => { calls.push(['signInWithIdToken', token, nonce]); return { session: {} }; },
    linkIdentity: async (token, nonce) => { calls.push(['linkIdentity', token, nonce]); return { session: {} }; },
    ...overrides,
  };
}

test('native Apple success uses hashed nonce for Apple and raw nonce for Supabase', async () => {
  const mock = deps();
  const result = await runAppleAuth(mock, false);
  assert.equal(result.displayName, 'Fredrik Nerland');
  assert.deepEqual(mock.calls, [['signIn', { nonce: 'hashed:raw-nonce' }], ['signInWithIdToken', 'id-token', 'raw-nonce']]);
});

test('anonymous Apple success uses identity linking and keeps the guest path explicit', async () => {
  const mock = deps();
  await runAppleAuth(mock, true);
  assert.equal(mock.calls[1][0], 'linkIdentity');
});

test('cancelled native login propagates cancellation without a Supabase call', async () => {
  const mock = deps({ signIn: async () => { const error = new Error('cancelled'); error.code = 'ERR_REQUEST_CANCELED'; throw error; } });
  await assert.rejects(runAppleAuth(mock, false), { code: 'ERR_REQUEST_CANCELED' });
  assert.equal(mock.calls.length, 0);
});

test('missing identity token rejects before any Supabase authentication call', async () => {
  const mock = deps({ signIn: async () => ({ identityToken: null }) });
  await assert.rejects(runAppleAuth(mock, false), /identity token/);
  assert.equal(mock.calls.length, 0);
});

test('availability and Supabase errors are surfaced', async () => {
  await assert.rejects(runAppleAuth(deps({ isAvailable: async () => false }), false), /not available/);
  const mock = deps({ signInWithIdToken: async () => { throw new Error('Supabase failed'); } });
  await assert.rejects(runAppleAuth(mock, false), /Supabase failed/);
});

test('empty or missing first-consent names never become profile names', () => {
  assert.equal(formatAppleDisplayName(null), '');
  assert.equal(formatAppleDisplayName({ givenName: '', familyName: null }), '');
});

