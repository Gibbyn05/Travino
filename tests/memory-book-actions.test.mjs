import test from 'node:test';
import assert from 'node:assert/strict';
import { canRemoveMemory, memoryRemovalPrompt, viewerStepIndex } from '../src/memory-book-actions.ts';

test('memory removal requires an editable book and confirmation prompt', () => {
  assert.equal(canRemoveMemory(false, true), true);
  assert.equal(memoryRemovalPrompt(false), 'Remove this photo?');
  assert.equal(canRemoveMemory(true, true), false);
  assert.equal(memoryRemovalPrompt(true), null);
});

test('viewer opens at a photo index and closes at the boundary', () => {
  const photos = [{ id: 'first' }, { id: 'second' }];
  const opened = photos.findIndex((photo) => photo.id === 'second');
  assert.equal(opened, 1);
  assert.equal(viewerStepIndex(opened, photos.length, -1), 0);
  assert.equal(viewerStepIndex(opened, photos.length, 1), null);
});
