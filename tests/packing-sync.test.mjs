import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
function load(path, deps = {}) {
  const source = read(path)
    .replace("import { supabase } from './lib/supabase';", 'const { supabase } = globalThis.__deps;')
    .replace("import * as Crypto from 'expo-crypto';", '')
    .replace(/import type \{[^}]*\} from '\.\/store';/, '');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const context = { console, globalThis: { __deps: deps }, exports: {} };
  vm.runInNewContext(outputText, context);
  return context.exports;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const denied = { code: '42501', message: 'denied' };

/** A packing table with the access rules the database enforces for `userId`. */
function fakeDatabase(rows, userId) {
  const table = new Map(rows.map((row) => [row.id, { trip_id: 'T', title: row.id, category: 'Other', visibility: 'shared', assigned_to: null, completed: false, ...row }]));
  const writes = [];
  const supabase = {
    from(name) {
      assert.equal(name, 'shared_trip_packing_items');
      return {
        select: () => ({ eq: () => ({ is: async () => ({ data: [...table.values()].filter((row) => row.visibility === 'shared' || row.created_by === userId).map((row) => ({ ...row })), error: null }) }) }),
        async upsert(items) {
          writes.push(...items.map((item) => ['insert', item.id]));
          if (items.some((item) => item.created_by !== userId)) return { error: denied };
          items.forEach((item) => table.set(item.id, { ...item }));
          return { error: null };
        },
        update: (patch) => ({ eq: (_, id) => ({ eq: async () => {
          writes.push(['update', id]);
          const row = table.get(id);
          if (row.assigned_to && row.assigned_to !== userId) return { error: denied };
          Object.assign(row, patch);
          return { error: null };
        } }) }),
        delete: () => ({ in: async (_, ids) => { ids.forEach((id) => { writes.push(['delete', id]); table.delete(id); }); return { error: null }; } }),
      };
    },
  };
  return { table, writes, sync: (packing) => load('../src/shared-trips.ts', { supabase }).syncCanonicalTrip({ id: 'local', sharedTripId: 'T', activities: [], packing }, userId) };
}
const item = (id, createdBy, extra = {}) => ({ id, title: id, category: 'Other', done: false, visibility: 'shared', createdBy, ...extra });

test('a member can tick an assigned item and add their own next to items from others', async () => {
  const db = fakeDatabase([{ id: 'tent', created_by: 'owner', assigned_to: 'member' }, { id: 'map', created_by: 'owner' }], 'member');
  const delivered = await db.sync([item('tent', 'owner', { assignedTo: 'member', done: true, donePending: 't1' }), item('map', 'owner'), item('socks', 'member')]);
  assert.equal(db.table.get('tent').completed, true);
  assert.equal(db.table.get('socks').created_by, 'member');
  assert.deepEqual(db.writes, [['insert', 'socks'], ['update', 'tent']]);
  assert.deepEqual(plain(delivered), [{ itemId: 'tent', donePending: 't1' }]);
});

test('an owner with an old copy does not undo what a member packed', async () => {
  const db = fakeDatabase([{ id: 'tent', created_by: 'owner', assigned_to: 'member', completed: true }], 'owner');
  await db.sync([item('tent', 'owner', { assignedTo: 'member' }), item('rope', 'owner')]);
  assert.equal(db.table.get('tent').completed, true);
  assert.deepEqual(db.writes, [['insert', 'rope']]);
});

test('an item its creator deleted is not brought back by another member', async () => {
  const db = fakeDatabase([], 'member');
  await db.sync([item('tent', 'owner', { done: true, donePending: 't1' })]);
  assert.deepEqual(db.writes, []);
});

test('one rejected tick is reported without stopping the other ticks', async () => {
  const db = fakeDatabase([{ id: 'tent', created_by: 'owner', assigned_to: 'someone' }, { id: 'map', created_by: 'owner' }], 'member');
  await assert.rejects(db.sync([item('tent', 'owner', { done: true, donePending: 't1' }), item('map', 'owner', { done: true, donePending: 't2' })]), (error) => error === denied);
  assert.equal(db.table.get('tent').completed, false);
  assert.equal(db.table.get('map').completed, true);
});

test('removing your own item deletes it, and hiding an item from someone else does not', async () => {
  const db = fakeDatabase([{ id: 'mine', created_by: 'member' }, { id: 'theirs', created_by: 'owner' }], 'member');
  await db.sync([]);
  assert.deepEqual(db.writes, [['delete', 'mine']]);
});

test('a refresh keeps an unsent tick and otherwise follows the server', () => {
  const { mergeCanonicalTrip } = load('../src/shared-trips.ts');
  const rows = ['tent', 'map'].map((id) => ({ id, title: id, category: 'Other', completed: false, visibility: 'shared', created_by: 'owner' }));
  const merged = mergeCanonicalTrip({ activities: [], packing: [item('tent', 'owner', { done: true, donePending: 't1' }), item('map', 'owner', { done: true })] }, { trip: {}, activities: [], members: [], packing: rows }, 'member');
  assert.deepEqual(plain(merged.packing.map(({ id, done, donePending }) => ({ id, done, donePending }))), [{ id: 'tent', done: true, donePending: 't1' }, { id: 'map', done: false }]);
});

test('markers clear on delivery, survive a newer tick, and never reach the stored copy', () => {
  const { clearDeliveredTicks, withoutPendingTicks } = load('../src/packing-reconciliation.ts');
  const trip = { packing: [item('a', 'x', { donePending: 't1' }), item('b', 'x', { donePending: 't3' })] };
  const cleared = clearDeliveredTicks(trip, [{ itemId: 'a', donePending: 't1' }, { itemId: 'b', donePending: 't2' }]);
  assert.deepEqual(plain(cleared.packing.map((entry) => entry.donePending ?? null)), [null, 't3']);
  assert.equal(withoutPendingTicks(trip).packing.some((entry) => 'donePending' in entry), false);
});
