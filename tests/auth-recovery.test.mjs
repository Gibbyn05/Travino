import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAuthEvent, invalidateSession } from '../src/session-lifecycle.ts';
import { beginRecoveryIntent, clearRecoveryState, isRecoveryActive, isValidatedRecoveryFor, markRecoveryFailed, markRecoverySession, recoveryState, resetRecoveryStateForTests, shouldRedirectToOnboarding } from '../src/auth-recovery.ts';

test.beforeEach(() => {
  resetRecoveryStateForTests();
  invalidateSession();
});

test('recovery stays on reset while onboarding is incomplete', () => {
  beginRecoveryIntent();
  const result = applyAuthEvent('PASSWORD_RECOVERY', { user: { id: 'recovery-user' } });
  assert.equal(result.identity?.userId, 'recovery-user');
  assert.equal(markRecoverySession('recovery-user'), true);
  assert.equal(isValidatedRecoveryFor('recovery-user'), true);
  assert.equal(shouldRedirectToOnboarding('/auth/reset', true, isRecoveryActive()), false);
});

test('recovery remains distinct from ordinary sign in when onboarding is complete', () => {
  applyAuthEvent('SIGNED_IN', { user: { id: 'ordinary-user' } });
  assert.equal(shouldRedirectToOnboarding('/auth', true, isRecoveryActive()), true);
  beginRecoveryIntent();
  markRecoverySession('ordinary-user');
  assert.equal(shouldRedirectToOnboarding('/auth/reset', true, isRecoveryActive()), false);
});

test('an ordinary stored session is never proof of recovery', () => {
  beginRecoveryIntent();
  const result = applyAuthEvent('INITIAL_SESSION', { user: { id: 'stored-user' } });
  assert.equal(result.identity?.userId, 'stored-user');
  assert.equal(isValidatedRecoveryFor('stored-user'), false);
  assert.equal(recoveryState(), 'intent');
  assert.equal(markRecoverySession(null), false);
  assert.equal(markRecoverySession(undefined), false);
  assert.equal(isValidatedRecoveryFor('stored-user'), false);
});

test('fake recovery flags without a validated session remain untrusted', () => {
  beginRecoveryIntent();
  assert.equal(isRecoveryActive(), true);
  assert.equal(markRecoverySession(null), false);
  assert.equal(recoveryState(), 'intent');
  markRecoveryFailed();
  assert.equal(isRecoveryActive(), false);
  assert.equal(isValidatedRecoveryFor('fake-user'), false);
});

test('delayed session hydration does not redirect recovery intent', () => {
  beginRecoveryIntent();
  assert.equal(recoveryState(), 'intent');
  assert.equal(shouldRedirectToOnboarding('/auth/reset', false, isRecoveryActive()), false);
  markRecoverySession('late-user');
  assert.equal(shouldRedirectToOnboarding('/auth/reset', true, isRecoveryActive()), false);
});

test('auth event ordering validates only a recovery session', () => {
  beginRecoveryIntent();
  applyAuthEvent('SIGNED_IN', { user: { id: 'recovery-user' } });
  assert.equal(isRecoveryActive(), true);
  assert.equal(isValidatedRecoveryFor('recovery-user'), false);
  applyAuthEvent('PASSWORD_RECOVERY', { user: { id: 'recovery-user' } });
  assert.equal(markRecoverySession('recovery-user'), true);
  assert.equal(isValidatedRecoveryFor('recovery-user'), true);
});

test('reloading reset route without a validated session stays on reset with an actionable failure', () => {
  beginRecoveryIntent();
  markRecoveryFailed();
  assert.equal(recoveryState(), 'failed');
  assert.equal(shouldRedirectToOnboarding('/auth/reset', true, isRecoveryActive()), false);
  assert.equal(shouldRedirectToOnboarding('/auth', true, isRecoveryActive()), true);
});

test('invalid or expired recovery clears authorization state without signing out', () => {
  beginRecoveryIntent();
  markRecoveryFailed();
  assert.equal(isRecoveryActive(), false);
  clearRecoveryState();
  assert.equal(recoveryState(), 'idle');
});

test('successful password update leaves recovery mode for normal auth navigation', () => {
  beginRecoveryIntent();
  markRecoverySession('user-a');
  clearRecoveryState();
  assert.equal(isRecoveryActive(), false);
  assert.equal(shouldRedirectToOnboarding('/auth', true, false), true);
});

test('sign out clears recovery state and prevents leakage into a later visit', () => {
  beginRecoveryIntent();
  markRecoverySession('user-a');
  clearRecoveryState();
  assert.equal(recoveryState(), 'idle');
  beginRecoveryIntent();
  applyAuthEvent('INITIAL_SESSION', { user: { id: 'user-b' } });
  assert.equal(isValidatedRecoveryFor('user-b'), false);
});

test('reload after a consumed recovery link requires a new validated recovery event', () => {
  beginRecoveryIntent();
  markRecoverySession('user-a');
  clearRecoveryState();
  beginRecoveryIntent();
  applyAuthEvent('INITIAL_SESSION', { user: { id: 'user-a' } });
  assert.equal(isValidatedRecoveryFor('user-a'), false);
  assert.equal(markRecoverySession(null), false);
  markRecoveryFailed();
  assert.equal(recoveryState(), 'failed');
});
