import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const safeError = 'Account deletion could not be completed. No success is reported. Please try again or contact support.';
const storageBuckets = ['profile-avatars', 'memory-book', 'trip-media', 'trip-receipts'] as const;
type Claim = { status: string; phase: string; claim_token: string | null; transfer_plan?: TransferSelection[] };
type TransferSelection = { trip_id: string; recipient_id: string };

function claimToken() {
  return crypto.randomUUID();
}

async function mark(admin: ReturnType<typeof createClient>, userId: string, token: string, phase: string, status = 'running', error?: string) {
  const { data, error: markError } = await admin.rpc('record_account_deletion_phase', { p_user_id: userId, p_claim_token: token, p_phase: phase, p_status: status, p_error: error?.slice(0, 500) ?? null });
  if (markError || data !== true) throw new Error('Deletion progress could not be recorded');
}

async function deleteRows(admin: ReturnType<typeof createClient>, table: string, filters: string, value: string) {
  const { error } = await admin.from(table).delete().or(filters.split(',').map((filter) => `${filter}.eq.${value}`).join(','));
  if (error) throw new Error(`Could not remove ${table}`);
}

async function listStoragePaths(admin: ReturnType<typeof createClient>, bucket: string, prefix: string): Promise<string[]> {
  const paths: string[] = [];
  const folders = [prefix];
  while (folders.length) {
    const folder = folders.shift() as string;
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await admin.storage.from(bucket).list(folder, { limit: 1000, offset });
      if (error) throw new Error(`Could not inspect ${bucket} storage`);
      if (!data?.length) break;
      for (const item of data) {
        const child = `${folder}/${item.name}`;
        if (item.id || item.metadata) paths.push(child);
        else folders.push(child);
      }
      if (data.length < 1000) break;
    }
  }
  return paths;
}

async function deleteStorage(admin: ReturnType<typeof createClient>, userId: string) {
  for (const bucket of storageBuckets) {
    const paths = await listStoragePaths(admin, bucket, userId);
    for (let offset = 0; offset < paths.length; offset += 1000) {
      const { error } = await admin.storage.from(bucket).remove(paths.slice(offset, offset + 1000));
      if (error) throw new Error(`Could not remove ${bucket} storage`);
    }
  }
}

async function ownedSharedTrips(admin: ReturnType<typeof createClient>, userId: string) {
  const { data, error } = await admin.from('shared_trips').select('id,title,owner_id').eq('owner_id', userId);
  if (error) throw new Error('Could not inspect shared trips');
  return (data ?? []).map((trip) => ({ trip_id: String(trip.id), title: String(trip.title ?? 'Trip'), owner_id: String(trip.owner_id) }));
}

async function transferOptions(admin: ReturnType<typeof createClient>, userId: string) {
  const trips = await ownedSharedTrips(admin, userId);
  const result = [];
  for (const trip of trips) {
    const { data: members, error } = await admin.from('shared_trip_members').select('user_id,role,status,profiles(display_name)').eq('trip_id', trip.trip_id).eq('status', 'active');
    if (error) throw new Error('Could not inspect shared trip members');
    const eligible_members = (members ?? []).filter((member) => member.user_id !== userId && member.role === 'member').map((member) => {
      const profile = Array.isArray(member.profiles) ? member.profiles[0] : member.profiles;
      return { user_id: String(member.user_id), display_name: String(profile?.display_name ?? 'Traveler') };
    });
    result.push({ trip_id: trip.trip_id, title: trip.title, eligible_members });
  }
  return result;
}

function parseTransferPlan(value: unknown): TransferSelection[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is TransferSelection => Boolean(entry && typeof entry === 'object' && typeof (entry as TransferSelection).trip_id === 'string' && typeof (entry as TransferSelection).recipient_id === 'string'));
}

async function validateTransferPlan(admin: ReturnType<typeof createClient>, userId: string, plan: TransferSelection[]) {
  const options = await transferOptions(admin, userId);
  const byTrip = new Map(plan.map((entry) => [entry.trip_id, entry.recipient_id]));
  if (byTrip.size !== plan.length) throw new Error('Every trip may have only one recipient');
  for (const trip of options) {
    const recipient = byTrip.get(trip.trip_id);
    if (!recipient || !trip.eligible_members.some((member) => member.user_id === recipient)) throw new Error('A transfer recipient is not an active member');
  }
  for (const selection of plan) {
    if (options.some((trip) => trip.trip_id === selection.trip_id)) continue;
    const { data: trip, error } = await admin.from('shared_trips').select('id,owner_id').eq('id', selection.trip_id).maybeSingle();
    if (error || !trip || trip.owner_id !== selection.recipient_id) throw new Error('A transfer plan no longer matches the current owner');
    const { data: member, error: memberError } = await admin.from('shared_trip_members').select('user_id,role,status').eq('trip_id', selection.trip_id).eq('user_id', selection.recipient_id).maybeSingle();
    if (memberError || !member || member.status !== 'active' || member.role !== 'owner') throw new Error('A transferred owner is not an active owner');
  }
  return options;
}

async function transferOwnedTrips(admin: ReturnType<typeof createClient>, userId: string, plan: TransferSelection[]) {
  const options = await validateTransferPlan(admin, userId, plan);
  for (const trip of options) {
    const recipientId = plan.find((entry) => entry.trip_id === trip.trip_id)?.recipient_id;
    if (!recipientId) throw new Error('A transfer recipient is missing');
    const { error } = await admin.rpc('transfer_shared_trip_owner', { p_trip_id: trip.trip_id, p_from_user_id: userId, p_to_user_id: recipientId });
    if (error) throw new Error('Could not transfer shared trip ownership');
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const authorization = request.headers.get('Authorization');
  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!authorization?.startsWith('Bearer ') || !url || !anonKey || !serviceKey) return json({ error: 'Account deletion is not configured.' }, 503);

  const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: authorization } } });
  const { data, error: authError } = await authClient.auth.getUser();
  if (authError || !data.user) return json({ error: 'Your session is no longer valid. Sign in again and retry.' }, 401);
  const userId = data.user.id;
  const providers = Array.isArray(data.user.identities) ? data.user.identities.map((identity) => identity.provider) : [];
  // The current app does not persist an Apple authorization code, access token,
  // or refresh token server-side. Refuse before any destructive step until the
  // supported server-side token exchange and revoke flow exists.
  if (providers.includes('apple')) return json({ error: 'Apple account deletion is awaiting secure server-side token revocation setup.' }, 503);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  let body: { mode?: string; transfers?: unknown } = {};
  try { body = await request.json(); } catch { /* empty body is handled as an incomplete transfer plan */ }
  const mode = body.mode === 'preview' ? 'preview' : 'delete';
  if (mode === 'preview') return json({ ok: true, trips: await transferOptions(admin, userId) });
  const transferPlan = parseTransferPlan(body.transfers);
  const token = claimToken();
  const { data: claimRows, error: claimError } = await admin.rpc('claim_account_deletion', { p_user_id: userId, p_claim_token: token, p_transfer_plan: transferPlan });
  if (claimError) return json({ error: 'Account deletion is not configured.' }, 503);
  const claim = (Array.isArray(claimRows) ? claimRows[0] : claimRows) as Claim | null;
  if (!claim) return json({ error: 'Account deletion could not be started.' }, 500);
  if (claim.status === 'completed') return json({ ok: true, already_completed: true });
  if (claim.claim_token !== token) return json({ error: 'Account deletion is already being processed. Try again shortly.' }, 409);

  try {
    await mark(admin, userId, token, 'preflight');
    const savedPlan = parseTransferPlan(claim.transfer_plan);
    const effectivePlan = transferPlan.length ? transferPlan : savedPlan;
    const ownedTrips = await ownedSharedTrips(admin, userId);
    if (ownedTrips.length && !effectivePlan.length) {
      await mark(admin, userId, token, 'transfer_required', 'failed', 'Shared trip ownership requires an explicit recipient');
      return json({ code: 'transfer_required', error: 'Choose a current trip member to take over each shared trip before deleting this account.' }, 409);
    }
    if (ownedTrips.length) {
      await mark(admin, userId, token, 'transfer');
      await transferOwnedTrips(admin, userId, effectivePlan);
    }
    const checks = [
      ['shared_trip_activities', 'created_by'],
      ['shared_trip_packing_items', 'created_by'],
      ['trip_expenses', 'created_by'],
    ] as const;
    for (const [table, column] of checks) {
      const { count, error } = await admin.from(table).select('id', { count: 'exact', head: true }).eq(column, userId);
      if (error) throw new Error(`Could not check owned contributions in ${table}`);
      if ((count ?? 0) > 0) throw new Error('Owned shared contributions require explicit cleanup policy');
    }
    await mark(admin, userId, token, 'database');
    for (const [table, columns] of [['travel_states', 'user_id'], ['push_devices', 'user_id'], ['push_tokens', 'user_id'], ['profiles', 'id'], ['shared_trip_members', 'user_id'], ['travel_trip_memberships', 'owner_id,member_id'], ['friendships', 'requester_id,addressee_id'], ['direct_messages', 'sender_id,recipient_id'], ['memory_book_entries', 'user_id'], ['feedback', 'user_id']] as const) {
      await deleteRows(admin, table, columns, userId);
    }
    await mark(admin, userId, token, 'storage');
    await deleteStorage(admin, userId);
    await mark(admin, userId, token, 'auth');
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
    if (deleteError) throw new Error('Authentication account could not be closed');
    await mark(admin, userId, token, 'completed', 'completed');
    return json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : safeError;
    try { await mark(admin, userId, token, 'failed', 'failed', message); } catch { /* retain the original failure response */ }
    console.error('[delete-account] deletion failed', { userId, phase: claim.phase });
    return json({ error: safeError }, 500);
  }
});
