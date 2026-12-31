import test from 'node:test';
import assert from 'node:assert/strict';
import { accountDeletionConfirmed, accountDeletionPhaseAfterResponse, canStartAccountDeletion } from '../src/account-deletion.ts';

test('disabled delete action cannot call the client, including repeated taps', () => {
  assert.equal(canStartAccountDeletion(false, 'idle'), false);
  assert.equal(canStartAccountDeletion(false, 'deleting'), false);
  assert.equal(canStartAccountDeletion(true, 'deleting'), false);
});

test('confirmation is required before an enabled deletion can start', () => {
  assert.equal(canStartAccountDeletion(true, 'confirming'), false);
  assert.equal(canStartAccountDeletion(true, 'idle'), false);
  assert.equal(canStartAccountDeletion(true, 'idle', true), true);
});

test('errors and incomplete responses never confirm or clear local state', () => {
  assert.equal(accountDeletionConfirmed(null, new Error('network')), false);
  assert.equal(accountDeletionConfirmed({ ok: false }, null), false);
  assert.equal(accountDeletionConfirmed({ data: { ok: true } }, null), false);
  assert.equal(accountDeletionPhaseAfterResponse({ ok: false }, null), 'failed');
  assert.equal(accountDeletionPhaseAfterResponse(null, new Error('timeout')), 'failed');
});

test('only explicit ok true confirms deletion and permits cleanup', () => {
  assert.equal(accountDeletionConfirmed({ ok: true }, null), true);
  assert.equal(accountDeletionPhaseAfterResponse({ ok: true }, null), 'deleted');
});
