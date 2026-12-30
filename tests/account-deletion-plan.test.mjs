import test from 'node:test';
import assert from 'node:assert/strict';
import { appleDeletionReady, blocksForSharedData, canReportSuccess, claimDecision, runDeletionPhases, storagePageOffsets } from '../src/account-deletion-plan.ts';

test('concurrent deletion claims are serialized and stale claims can be reclaimed', () => {
  assert.equal(claimDecision({ status: 'running', claimToken: 'other', claimExpiresAt: 100 }, 'mine', 99), 'busy');
  assert.equal(claimDecision({ status: 'running', claimToken: 'other', claimExpiresAt: 100 }, 'mine', 101), 'acquired');
  assert.equal(claimDecision({ status: 'completed' }, 'mine', 101), 'completed');
});

test('storage deletion handles pagination without skipping a page', () => {
  assert.deepEqual(storagePageOffsets(0), []);
  assert.deepEqual(storagePageOffsets(2001), [0, 1000, 2000]);
});

test('shared ownership blocks destructive deletion until transfer is decided', () => {
  assert.equal(blocksForSharedData({ ownedTrips: 0, createdActivities: 0, createdPacking: 0, createdExpenses: 0 }), false);
  assert.equal(blocksForSharedData({ ownedTrips: 1, createdActivities: 0, createdPacking: 0, createdExpenses: 0 }), true);
});

test('Apple deletion requires both server configuration and token material', () => {
  assert.equal(appleDeletionReady('apple', false, true), false);
  assert.equal(appleDeletionReady('apple', true, false), false);
  assert.equal(appleDeletionReady('apple', true, true), true);
  assert.equal(appleDeletionReady('email', false, false), true);
});

test('success requires auth deletion and progress confirmation', () => {
  assert.equal(canReportSuccess(false, true), false);
  assert.equal(canReportSuccess(true, false), false);
  assert.equal(canReportSuccess(true, true), true);
});

test('each destructive phase fails closed in the mock flow', async () => {
  const phases = ['preflight', 'database', 'storage', 'auth'];
  for (const phase of phases) {
    const result = await runDeletionPhases(phases, phase);
    assert.deepEqual(result, { status: 'failed', phase });
  }
  assert.deepEqual(await runDeletionPhases(phases), { status: 'completed', phase: 'completed' });
});
