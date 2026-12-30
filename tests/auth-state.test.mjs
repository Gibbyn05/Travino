import test from 'node:test';
import assert from 'node:assert/strict';
import { accountStateKey, canEnterApp, isAnonymousUser } from '../src/auth-state.ts';

test('account caches are isolated by stable user id', () => {
  assert.notEqual(accountStateKey('a'), accountStateKey('b'));
  assert.equal(accountStateKey('a'), '@travino/state-v2:a');
});

test('anonymous and missing sessions cannot enter the app', () => {
  assert.equal(isAnonymousUser({ id: 'guest', is_anonymous: true }), true);
  assert.equal(canEnterApp({ id: 'guest', is_anonymous: true }), false);
  assert.equal(canEnterApp(null), false);
  assert.equal(canEnterApp({ id: 'account' }), true);
});
