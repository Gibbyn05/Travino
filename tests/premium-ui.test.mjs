import test from 'node:test';
import assert from 'node:assert/strict';
import { premiumFreeRoute, premiumOfferingsPhase } from '../src/lib/premium-ui.ts';

test('Skip routes onboarding paywall to the intended free destination', () => {
  assert.equal(premiumFreeRoute('new-trip'), '/new-trip');
  assert.equal(premiumFreeRoute(['new-trip']), '/new-trip');
  assert.equal(premiumFreeRoute('tabs'), '/(tabs)');
  assert.equal(premiumFreeRoute(undefined), '/(tabs)');
});

test('offerings state ends loading for web, empty and failed results', () => {
  assert.equal(premiumOfferingsPhase('web', true, undefined, {}), 'unsupported');
  assert.equal(premiumOfferingsPhase('ios', true, undefined, {}), 'loading');
  assert.equal(premiumOfferingsPhase('ios', false, undefined, {}), 'empty');
  assert.equal(premiumOfferingsPhase('ios', false, 'request failed', {}), 'error');
  assert.equal(premiumOfferingsPhase('ios', false, undefined, { yearly: {} }), 'ready');
});
