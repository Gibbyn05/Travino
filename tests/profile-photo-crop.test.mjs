import test from 'node:test';
import assert from 'node:assert/strict';
import { profilePhotoCropRect } from '../src/profile-photo-crop.ts';

function assertInside(rect, width, height) {
  assert.equal(rect.width, rect.height);
  assert.ok(rect.width > 0);
  assert.ok(rect.originX >= 0);
  assert.ok(rect.originY >= 0);
  assert.ok(rect.originX + rect.width <= width);
  assert.ok(rect.originY + rect.height <= height);
  assert.equal(Number.isInteger(rect.originX), true);
  assert.equal(Number.isInteger(rect.originY), true);
  assert.equal(Number.isInteger(rect.width), true);
}

test('profile crop stays inside a landscape source at the edges', () => {
  const rect = profilePhotoCropRect({ sourceWidth: 4032, sourceHeight: 3024, cropSize: 360, baseScale: 360 / 3024, zoom: 1, offsetX: 9999, offsetY: -9999 });
  assertInside(rect, 4032, 3024);
});

test('profile crop stays inside a portrait source with fractional zoom', () => {
  const rect = profilePhotoCropRect({ sourceWidth: 3024, sourceHeight: 4032, cropSize: 311, baseScale: 311 / 3024, zoom: 1.37, offsetX: -140.5, offsetY: 180.25 });
  assertInside(rect, 3024, 4032);
});

test('profile crop handles invalid dimensions without producing an invalid rectangle', () => {
  const rect = profilePhotoCropRect({ sourceWidth: 0, sourceHeight: Number.NaN, cropSize: 360, baseScale: 0, zoom: 0, offsetX: 0, offsetY: 0 });
  assertInside(rect, 1, 1);
});
