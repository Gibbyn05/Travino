import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareFeedbackDraft, reuseFeedbackSubmissionId } from '../src/feedback.ts';

test('feedback drafts match the edge function contract and trim input', () => {
  assert.deepEqual(prepareFeedbackDraft('problem', '  Broken map  ', '  The map is blank.  '), {
    draft: { type: 'problem', title: 'Broken map', description: 'The map is blank.' },
  });
  assert.equal(prepareFeedbackDraft('feature', ' ', 'idea').error, 'Please enter a title and description before sending.');
  assert.equal(prepareFeedbackDraft('feature', 'title', 'x'.repeat(2001)).error, 'The description is too long.');
});

test('feedback retries reuse the same submission id only for the same draft', () => {
  assert.equal(reuseFeedbackSubmissionId('submission-1', 'problem|title|description', 'problem|title|description'), 'submission-1');
  assert.equal(reuseFeedbackSubmissionId('submission-1', 'problem|title|description', 'problem|changed|description'), null);
});
