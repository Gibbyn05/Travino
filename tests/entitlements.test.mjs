import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAddMemoryPhoto,
  canCreateTrip,
  canUseStyle,
  isActiveTrip,
  isPlus,
  isPlusFromCustomerInfo,
  limits,
} from '../src/lib/entitlements.ts';

const today = new Date('2026-10-21T12:00:00Z');

test('free and Plus plans expose the requested limits', () => {
  assert.equal(limits(false).maxActiveTrips, 1);
  assert.equal(limits(false).maxMemoryPhotos, 20);
  assert.equal(limits(true).maxActiveTrips, Infinity);
  assert.equal(limits(true).maxMemoryPhotos, Infinity);
});

test('plan expiry and debug override resolve Plus status', () => {
  assert.equal(isPlus('plus', '2026-10-22T00:00:00Z', false, today), true);
  assert.equal(isPlus('plus', '2026-10-20T00:00:00Z', false, today), false);
  assert.equal(isPlus('free', undefined, true, today), true);
});

test('RevenueCat travino_pro entitlement resolves Plus status', () => {
  assert.equal(isPlusFromCustomerInfo({ entitlements: { active: { travino_pro: {} } } }), true);
  assert.equal(isPlusFromCustomerInfo({ entitlements: { active: {} } }), false);
});

test('only one active trip is allowed on Free', () => {
  const active = { startDate: '2026-10-20', endDate: '2026-10-25' };
  const completed = { completionState: 'completed', startDate: '2026-10-01', endDate: '2026-10-05' };
  assert.equal(isActiveTrip(active, today), true);
  assert.equal(canCreateTrip([completed], false, today), true);
  assert.equal(canCreateTrip([active], false, today), false);
  assert.equal(canCreateTrip([active], true, today), true);
});

test('Free allows up to 20 photos and Plus is unlimited', () => {
  assert.equal(canAddMemoryPhoto(19, 1, false), true);
  assert.equal(canAddMemoryPhoto(20, 1, false), false);
  assert.equal(canAddMemoryPhoto(100, 10, true), true);
});

test('only default styles are available on Free', () => {
  assert.equal(canUseStyle('default', false), true);
  assert.equal(canUseStyle('cover', false), false);
  assert.equal(canUseStyle('frameColor', false), false);
  assert.equal(canUseStyle('pdfExport', false), false);
  assert.equal(canUseStyle('cover', true), true);
});
