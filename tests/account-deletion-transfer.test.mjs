import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTransferPreview, eligibleTransferMembers, remainingTransferSelections, validateTransferSelections } from '../src/account-deletion-transfer.ts';

const trips = [{
  tripId: 'phuket', title: 'Phuket', ownerId: 'owner', members: [
    { userId: 'owner', displayName: 'Owner', role: 'owner', status: 'active' },
    { userId: 'member', displayName: 'Member', role: 'member', status: 'active' },
    { userId: 'removed', displayName: 'Removed', role: 'member', status: 'removed' },
  ],
}];

test('preview offers active members only and never selects a recipient automatically', () => {
  assert.deepEqual(eligibleTransferMembers(trips[0], 'owner').map((member) => member.userId), ['member']);
  const preview = buildTransferPreview(trips, 'owner');
  assert.equal(preview.trips[0].selectedRecipientId, null);
  assert.equal(preview.canContinue, false);
  assert.equal(preview.errors[0].code, 'missing_recipient');
});

test('removed or unknown recipients are rejected', () => {
  assert.equal(validateTransferSelections(trips, 'owner', [{ tripId: 'phuket', recipientId: 'removed' }])[0].code, 'invalid_recipient');
  assert.equal(validateTransferSelections(trips, 'owner', [{ tripId: 'phuket', recipientId: 'unknown' }])[0].code, 'invalid_recipient');
});

test('ownership changes after preview require revalidation', () => {
  const changed = [{ ...trips[0], ownerId: 'other' }];
  assert.equal(validateTransferSelections(changed, 'owner', [{ tripId: 'phuket', recipientId: 'member' }])[0].code, 'not_owner');
});

test('duplicate and extraneous selections never become a valid plan', () => {
  const duplicate = [{ tripId: 'phuket', recipientId: 'member' }, { tripId: 'phuket', recipientId: 'member' }];
  assert.equal(validateTransferSelections(trips, 'owner', duplicate).some((error) => error.code === 'duplicate_selection'), true);
  assert.equal(validateTransferSelections(trips, 'owner', [{ tripId: 'other', recipientId: 'member' }]).some((error) => error.code === 'invalid_recipient'), true);
});

test('a retry continues only the transfer work that did not complete', () => {
  const plan = [{ tripId: 'phuket', recipientId: 'member' }, { tripId: 'rome', recipientId: 'member-2' }];
  assert.deepEqual(remainingTransferSelections(plan, ['phuket']), [{ tripId: 'rome', recipientId: 'member-2' }]);
  assert.deepEqual(remainingTransferSelections(plan, []), plan);
});

