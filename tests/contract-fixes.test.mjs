import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function compile(source, fileName) {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    fileName,
  }).outputText;
}

const sharedTripsSource = fs.readFileSync(new URL('../src/shared-trips.ts', import.meta.url), 'utf8')
  .replace("import { supabase } from './lib/supabase';", "const { supabase } = globalThis.__contractFixDeps;")
  .replace("import * as Crypto from 'expo-crypto';", "const Crypto = { digestStringAsync: async () => '' };")
  .replace(/import type \{ Activity, PackingItem, Trip \} from '\.\/store';/, '');
const sharedTripsCompiled = compile(sharedTripsSource, 'shared-trips.ts');

const reconciliationSource = fs.readFileSync(new URL('../src/packing-reconciliation.ts', import.meta.url), 'utf8')
  .replace(/import type \{ PackingItem, Trip \} from '\.\/store';/, '');
const reconciliationCompiled = compile(reconciliationSource, 'packing-reconciliation.ts');

function loadModule(compiled, globals = {}) {
  const context = {
    console,
    globalThis: { ...globals },
    exports: {},
    module: { exports: {} },
  };
  vm.runInNewContext(compiled, context);
  return { ...context.exports, ...context.module.exports };
}

test('rejected completion reconciliation restores canonical state and preserves private local items', () => {
  const { reconcileRejectedPacking } = loadModule(reconciliationCompiled);
  const trip = {
    id: 'trip-1',
    title: 'Synthetic trip',
    city: 'Oslo',
    country: 'Norway',
    startDate: '',
    endDate: '',
    members: [],
    activities: [],
    wishes: [],
    memories: [],
    packing: [
      { id: 'shared-1', title: 'Passport', category: 'Documents', done: true, visibility: 'shared', assignedTo: 'member-b', createdBy: 'owner-a' },
      { id: 'private-1', title: 'Medicine', category: 'Essentials', done: true, visibility: 'private', createdBy: 'owner-a' },
    ],
  };
  const result = reconcileRejectedPacking(trip, [
    { id: 'shared-1', completed: false, visibility: 'shared', assigned_to: 'member-b', created_by: 'owner-a' },
  ]);
  assert.equal(result.packing.find((item) => item.id === 'shared-1').done, false);
  assert.equal(result.packing.find((item) => item.id === 'shared-1').assignedTo, 'member-b');
  assert.equal(result.packing.find((item) => item.id === 'private-1').done, true);
});

test('NULL canonical dates merge as empty values without undefined text', () => {
  const { mergeCanonicalTrip } = loadModule(sharedTripsCompiled, { __contractFixDeps: { supabase: null } });
  const trip = {
    id: 'trip-1',
    title: 'Synthetic trip',
    city: 'Oslo',
    country: 'Norway',
    startDate: '',
    endDate: '',
    members: [],
    activities: [],
    packing: [],
    wishes: [],
    memories: [],
  };
  const merged = mergeCanonicalTrip(trip, {
    trip: { title: 'Synthetic trip', city: 'Oslo', country: 'Norway', start_date: null, end_date: null },
    activities: [],
    packing: [],
    members: [],
  }, 'owner-a');
  assert.equal(merged.startDate, '');
  assert.equal(merged.endDate, '');
  assert.equal(JSON.stringify(merged).includes('undefined'), false);
});
