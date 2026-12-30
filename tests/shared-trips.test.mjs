import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';

const require = createRequire(import.meta.url);

const source = fs.readFileSync(new URL('../src/shared-trips.ts', import.meta.url), 'utf8')
  .replace("import { supabase } from './lib/supabase';", "const { supabase } = globalThis.__sharedTripsTestDeps;")
  .replace("import * as Crypto from 'expo-crypto';", "const Crypto = { digestStringAsync: async () => '' };")
  .replace(/import type \{ Activity, PackingItem, Trip \} from '\.\/store';/, '');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'shared-trips.ts',
}).outputText;

function makeTrip(overrides = {}) {
  return {
    id: 'trip-1',
    title: 'Synthetic trip',
    city: 'Oslo',
    country: 'Norway',
    startDate: '2030-06-01',
    endDate: '2030-06-05',
    members: [],
    activities: [],
    packing: [],
    wishes: [],
    memories: [],
    ...overrides,
  };
}

function loadSyncCanonicalTrip(mock) {
  const context = {
    console,
    globalThis: { __sharedTripsTestDeps: { supabase: mock } },
    exports: {},
    module: { exports: {} },
    require,
  };
  vm.runInNewContext(compiled, context, { filename: 'src/shared-trips.ts' });
  return context.module.exports.syncCanonicalTrip || context.exports.syncCanonicalTrip;
}

function createMock({ insertError = null, updateError = null } = {}) {
  const calls = [];
  const sharedTripPayloads = [];
  const mock = {
    calls,
    from(table) {
      calls.push({ op: 'from', table });
      if (table === 'shared_trips') {
        return {
          insert(payload) {
            calls.push({ op: 'insert', table, payload });
            sharedTripPayloads.push(payload);
            return Promise.resolve({ error: insertError });
          },
          update(payload) {
            calls.push({ op: 'update', table, payload });
            return {
              eq(column, value) {
                calls.push({ op: 'eq', table, column, value });
                return {
                  eq(nextColumn, nextValue) {
                    calls.push({ op: 'eq', table, column: nextColumn, value: nextValue });
                    return Promise.resolve({ error: updateError });
                  },
                };
              },
            };
          },
        };
      }
      if (table === 'shared_trip_members') {
        return {
          upsert(payload, options) {
            calls.push({ op: 'upsert', table, payload, options });
            return Promise.resolve({ error: null });
          },
        };
      }
      if (table === 'shared_trip_packing_items') {
        return {
          select(columns) {
            calls.push({ op: 'select', table, columns });
            return {
              eq(column, value) {
                calls.push({ op: 'eq', table, column, value });
                return {
                  is(nextColumn, nextValue) {
                    calls.push({ op: 'is', table, column: nextColumn, value: nextValue });
                    return Promise.resolve({ data: [], error: null });
                  },
                };
              },
            };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return { mock, calls, sharedTripPayloads };
}

function tripCalls(calls) {
  return calls.filter((call) => call.table === 'shared_trips');
}

test('syncCanonicalTrip inserts a new owner trip before any conflict handling', async () => {
  const { mock, calls } = createMock();
  const syncCanonicalTrip = loadSyncCanonicalTrip(mock);

  await syncCanonicalTrip(makeTrip(), 'owner-a');

  const callsForTrip = tripCalls(calls);
  assert.equal(callsForTrip[0].op, 'from');
  assert.equal(callsForTrip[1].op, 'insert');
  assert.equal(callsForTrip.some((call) => call.op === 'upsert'), false);
  assert.equal(callsForTrip.some((call) => call.op === 'update'), false);
});

test('syncCanonicalTrip updates once after only a 23505 insert conflict', async () => {
  const { mock, calls, sharedTripPayloads } = createMock({ insertError: { code: '23505', message: 'duplicate' } });
  const syncCanonicalTrip = loadSyncCanonicalTrip(mock);
  const trip = makeTrip({ title: 'Existing trip' });

  await syncCanonicalTrip(trip, 'owner-a');

  const callsForTrip = tripCalls(calls);
  assert.deepEqual(callsForTrip.map((call) => call.op), ['from', 'insert', 'from', 'update', 'eq', 'eq']);
  assert.equal(callsForTrip.filter((call) => call.op === 'update').length, 1);
  assert.equal(callsForTrip.find((call) => call.op === 'eq' && call.column === 'id').value, 'trip-1');
  assert.equal(callsForTrip.find((call) => call.op === 'eq' && call.column === 'owner_id').value, 'owner-a');
  assert.deepEqual(sharedTripPayloads[0], callsForTrip.find((call) => call.op === 'update').payload);
  assert.equal(callsForTrip.find((call) => call.op === 'update').payload.title, 'Existing trip');
});

test('syncCanonicalTrip can resync an existing trip through the conflict branch', async () => {
  const { mock, calls } = createMock({ insertError: { code: '23505', message: 'duplicate' } });
  const syncCanonicalTrip = loadSyncCanonicalTrip(mock);

  await syncCanonicalTrip(makeTrip({ city: 'Bergen' }), 'owner-b');

  const updates = tripCalls(calls).filter((call) => call.op === 'update');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].payload.city, 'Bergen');
  assert.equal(tripCalls(calls).filter((call) => call.op === 'insert').length, 1);
});

test('syncCanonicalTrip reports non-23505 insert errors without updating', async () => {
  const insertError = { code: '42501', message: 'permission denied' };
  const { mock, calls } = createMock({ insertError });
  const syncCanonicalTrip = loadSyncCanonicalTrip(mock);

  await assert.rejects(syncCanonicalTrip(makeTrip(), 'owner-a'), (error) => error === insertError);
  assert.equal(tripCalls(calls).some((call) => call.op === 'update'), false);
});

test('syncCanonicalTrip reports an update failure from the conflict branch', async () => {
  const updateError = { code: '42501', message: 'update denied' };
  const { mock, calls } = createMock({ insertError: { code: '23505', message: 'duplicate' }, updateError });
  const syncCanonicalTrip = loadSyncCanonicalTrip(mock);

  await assert.rejects(syncCanonicalTrip(makeTrip(), 'owner-a'), (error) => error === updateError);
  assert.equal(tripCalls(calls).filter((call) => call.op === 'update').length, 1);
});

function loadModule(supabase) {
  const context = { console, globalThis: { __sharedTripsTestDeps: { supabase } }, exports: {}, module: { exports: {} }, require };
  vm.runInNewContext(compiled, context, { filename: 'src/shared-trips.ts' });
  return { ...context.exports, ...context.module.exports };
}

test('the owner keeps sending new title and dates after sharing, and a member never does', async () => {
  const members = [{ accountId: 'owner-a', displayName: 'Ada', role: 'owner' }, { accountId: 'member-b', displayName: 'Bo', role: 'member' }];
  const trip = makeTrip({ id: 'local', sharedTripId: 'trip-1', title: 'New title', startDate: '2030-07-01', endDate: '', sharedMembers: members });
  const owner = createMock();
  await loadModule(owner.mock).syncCanonicalTrip(trip, 'owner-a');
  const update = tripCalls(owner.calls).find((call) => call.op === 'update');
  assert.equal(update.payload.title, 'New title');
  assert.equal(update.payload.end_date, null);
  assert.deepEqual(tripCalls(owner.calls).filter((call) => call.op === 'eq').map((call) => call.value), ['trip-1', 'owner-a']);
  const member = createMock();
  await loadModule(member.mock).syncCanonicalTrip(trip, 'member-b');
  assert.deepEqual(tripCalls(member.calls), []);
});

test('a joined trip starts with the shared content and nothing from the owner payload', () => {
  const { joinedTrip } = loadModule(null);
  const trip = joinedTrip('local', 'trip-1', {
    trip: { title: 'Rome', city: 'Rome', country: 'Italy', start_date: null, end_date: null, payload: { packing: [{ id: 'secret' }], memories: [{ id: 'private' }] } },
    activities: [{ id: 'a1', title: 'Colosseum', date: '2030-06-01' }],
    packing: [{ id: 'p1', title: 'Tent', category: 'Other', completed: false, visibility: 'shared', created_by: 'owner-a' }],
    members: [{ user_id: 'owner-a', display_name: 'Ada', role: 'owner', status: 'active' }],
  }, 'member-b');
  assert.equal(trip.id, 'local');
  assert.equal(trip.sharedTripId, 'trip-1');
  assert.equal(trip.startDate, '');
  assert.deepEqual([trip.activities.length, trip.packing.length, trip.memories.length, trip.members[0]], [1, 1, 0, 'Ada']);
  assert.equal(JSON.stringify(trip).includes('secret'), false);
});
