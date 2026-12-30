import { createClient } from 'npm:@supabase/supabase-js@2';

type EventRow = {
  id: string;
  kind: 'shared_packing_added' | 'member_joined';
  trip_id: string;
  actor_id: string;
  item_id?: string | null;
  claim_token: string;
  attempts: number;
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

function retryAt(attempts: number) {
  const minutes = Math.min(60, Math.max(1, 2 ** Math.min(attempts, 6)));
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const workerSecret = Deno.env.get('SHARED_TRIP_EVENT_WORKER_SECRET');
  if (!workerSecret || request.headers.get('x-travino-worker-secret') !== workerSecret) return json({ error: 'Unauthorized' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Function secrets are not configured.' }, 500);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: events, error: claimError } = await admin.rpc('claim_shared_trip_events', { p_limit: 20 });
  if (claimError) return json({ error: claimError.message }, 500);
  let processed = 0;
  for (const event of (events || []) as EventRow[]) {
    try {
      const { data: trip, error: tripError } = await admin.from('shared_trips').select('title').eq('id', event.trip_id).maybeSingle();
      if (tripError || !trip) throw tripError || new Error('Trip no longer exists');
      const { data: memberships, error: memberError } = await admin.from('shared_trip_members')
        .select('user_id,role,status').eq('trip_id', event.trip_id).eq('status', 'active');
      if (memberError) throw memberError;
      const recipientIds = (memberships || [])
        .filter((member) => event.kind === 'member_joined' ? member.role === 'owner' && member.user_id !== event.actor_id : member.user_id !== event.actor_id)
        .map((member) => member.user_id);
      if (!recipientIds.length) {
        await admin.rpc('finish_shared_trip_event', { p_id: event.id, p_claim_token: event.claim_token, p_succeeded: true });
        processed += 1;
        continue;
      }
      const { data: profiles, error: profileError } = await admin.from('profiles')
        .select('id,display_name,friend_activity_notifications_enabled,trip_member_notifications_enabled').in('id', recipientIds);
      if (profileError) throw profileError;
      const allowed = new Set((profiles || []).filter((profile) => event.kind === 'member_joined'
        ? profile.trip_member_notifications_enabled !== false
        : profile.friend_activity_notifications_enabled !== false).map((profile) => profile.id));
      const eligible = recipientIds.filter((id) => allowed.has(id));
      const { data: actor } = await admin.from('profiles').select('display_name').eq('id', event.actor_id).maybeSingle();
      let body = `${actor?.display_name || 'Someone'} added an item to shared packing for ${trip.title}`;
      if (event.kind === 'member_joined') body = `${actor?.display_name || 'Someone'} joined ${trip.title}`;
      const { data: tokens, error: tokenError } = await admin.from('push_tokens').select('expo_push_token').in('user_id', eligible);
      if (tokenError) throw tokenError;
      const messages = (tokens || []).map((token) => ({
        to: token.expo_push_token,
        title: event.kind === 'member_joined' ? 'Trip update' : 'Packing update',
        body,
        sound: 'default',
        data: { tripId: event.trip_id, route: event.kind === 'member_joined' ? 'trip' : 'packing' },
      }));
      if (messages.length) {
        const response = await fetch('https://exp.host/--/api/v2/push/send', { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(messages) });
        if (!response.ok) throw new Error(`Expo push returned ${response.status}`);
      }
      const { error: finishError } = await admin.rpc('finish_shared_trip_event', { p_id: event.id, p_claim_token: event.claim_token, p_succeeded: true });
      if (finishError) throw finishError;
      processed += 1;
    } catch (error) {
      await admin.rpc('finish_shared_trip_event', { p_id: event.id, p_claim_token: event.claim_token, p_succeeded: false, p_error: error instanceof Error ? error.message : String(error), p_retry_at: retryAt(event.attempts) });
    }
  }
  return json({ ok: true, claimed: (events || []).length, processed });
});
