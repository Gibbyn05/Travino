import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = fs.readFileSync(new URL('../supabase/functions/trip-notifications/index.ts', import.meta.url), 'utf8')
  .replace("import { createClient } from 'npm:@supabase/supabase-js@2';", '')
  .replace("import { packingAssignmentDedupeKey } from './packing-event.ts';", fs.readFileSync(new URL('../supabase/functions/trip-notifications/packing-event.ts', import.meta.url), 'utf8').replace('export ', ''));
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });

async function call(body, { rows = {}, invite = { data: { id: 'invite-1', deduplicated: false }, error: null }, insertError = null } = {}) {
  const log = { rpc: [], writes: [], pushes: [] };
  const data = { friendships: { id: 'f' }, travel_trip_memberships: { trip_id: 'T' }, push_devices: [{ expo_push_token: 'token' }], profiles: { display_name: 'Ada' }, shared_trips: { title: 'Rome' }, notification_events: [], ...rows };
  const query = (table) => {
    const result = { data: data[table] ?? null, error: null };
    const chain = { then: (resolve) => resolve(result), maybeSingle: async () => result };
    for (const name of ['select', 'eq', 'or', 'is', 'order', 'limit']) chain[name] = () => chain;
    for (const name of ['insert', 'upsert']) chain[name] = async (value) => { log.writes.push([name, table, value]); return { error: insertError }; };
    return chain;
  };
  const client = { auth: { getUser: async () => ({ data: { user: { id: 'owner' } }, error: null }) }, from: query, rpc: async (name, args) => { log.rpc.push([name, args]); return invite; } };
  let handler;
  vm.runInNewContext(outputText, {
    exports: {}, Response, console,
    createClient: () => client,
    Deno: { env: { get: () => 'set' }, serve: (value) => { handler = value; } },
    fetch: async (_url, init) => { log.pushes.push(...JSON.parse(init.body)); return new Response(JSON.stringify({ data: [{ status: 'ok' }] })); },
  });
  const response = await handler(new Request('https://example.test', { method: 'POST', headers: { Authorization: 'Bearer token' }, body: JSON.stringify({ tripId: 'T', tripTitle: 'Rome', recipientId: 'friend', ...body }) }));
  return { status: response.status, body: await response.json(), ...log };
}
const packingItem = { id: 'tent', updated_at: '2030-01-01T00:00:00Z', assignment_version: 2 };

test('adding a friend creates an invite and never a membership', async () => {
  const result = await call({ event: 'member_added' });
  assert.equal(result.rpc[0][0], 'create_shared_trip_member_invite');
  assert.deepEqual(result.writes, []);
  assert.equal(result.pushes.length, 1);
  assert.equal(result.pushes[0].data.inviteId, 'invite-1');
  assert.equal(result.pushes[0].body, 'Ada invited you to Rome');
});

test('a pending invite is not pushed again, and a refused invite is reported', async () => {
  const repeated = await call({ event: 'member_added' }, { invite: { data: { id: 'invite-1', deduplicated: true }, error: null } });
  assert.equal(repeated.body.reason, 'pending_invite_exists');
  assert.deepEqual(repeated.pushes, []);
  const refused = await call({ event: 'member_added' }, { invite: { data: null, error: { message: 'not authorized' } } });
  assert.equal(refused.status, 403);
  assert.deepEqual(refused.pushes, []);
});

test('a packing assignment goes through the event queue and never as a second push', async () => {
  const queued = await call({ event: 'packing_assigned', itemTitle: 'Tent' }, { rows: { shared_trip_packing_items: packingItem } });
  assert.equal(queued.writes[0][1], 'notification_events');
  assert.equal(queued.writes[0][2].dedupe_key, 'packing:tent:friend:2');
  const duplicate = await call({ event: 'packing_assigned', itemTitle: 'Tent' }, { rows: { shared_trip_packing_items: packingItem }, insertError: { code: '23505' } });
  assert.equal(duplicate.body.reason, 'canonical_event_already_queued');
  const unknown = await call({ event: 'packing_assigned', itemTitle: 'Tent' });
  assert.equal(unknown.body.reason, 'canonical_event_expected');
  assert.deepEqual([...queued.pushes, ...duplicate.pushes, ...unknown.pushes], []);
});
