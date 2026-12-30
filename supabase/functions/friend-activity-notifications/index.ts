import { createClient } from 'npm:@supabase/supabase-js@2';

type EventRecord = {
  id: string;
  kind: 'memory_photos' | 'trip_joined' | 'packing_assigned';
  actor_id: string;
  trip_id: string;
  photo_count: number;
  recipient_id?: string | null;
  item_title?: string | null;
  created_at: string;
  processed_at?: string | null;
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

function localTime(value: Date, timeZone: string) {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
  } catch {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(value);
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const webhookSecret = Deno.env.get('FRIEND_ACTIVITY_WEBHOOK_SECRET');
  if (!webhookSecret || request.headers.get('x-travino-webhook-secret') !== webhookSecret) return json({ error: 'Unauthorized' }, 401);
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return json({ error: 'Supabase function secrets are not configured.' }, 500);
  let payload: { record?: EventRecord };
  try { payload = await request.json(); } catch { return json({ error: 'Invalid JSON body.' }, 400); }
  const event = payload.record;
  if (!event?.id || !event.actor_id || !event.trip_id || !['memory_photos', 'trip_joined', 'packing_assigned'].includes(event.kind)) return json({ error: 'Invalid notification event.' }, 400);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: current, error: eventError } = await admin.from('notification_events').select('*').eq('id', event.id).maybeSingle();
  if (eventError) return json({ error: eventError.message }, 500);
  if (!current || current.processed_at) return json({ ok: true, skipped: true });

  // Packing assignment events can be delivered by both the database webhook
  // and an older direct client path. Claim the event before doing any push
  // work so concurrent workers cannot both deliver it. The short lease lets a
  // crashed worker be retried later without making uncertain sends exactly-once.
  let claimToken: string | null = null;
  if (event.kind === 'packing_assigned') {
    const { data: claimed, error: claimError } = await admin.rpc('claim_notification_event', { p_id: event.id });
    if (claimError) return json({ error: claimError.message }, 500);
    if (!claimed) return json({ ok: true, skipped: true, reason: 'already_processing' });
    claimToken = claimed;
  }
  const finishPacking = async (succeeded: boolean) => {
    if (!claimToken) return;
    await admin.rpc('finish_notification_event', {
      p_id: event.id,
      p_claim_token: claimToken,
      p_succeeded: succeeded,
    });
  };

  const recipients = new Set<string>();
  let memberships: Array<{ owner_id: string; member_id: string; trip_title: string }> = [];
  if (event.kind === 'packing_assigned') {
    const { data: member, error: memberError } = await admin.from('shared_trip_members').select('user_id,status')
      .eq('trip_id', event.trip_id).eq('user_id', event.recipient_id || '').eq('status', 'active').maybeSingle();
    if (memberError) return json({ error: memberError.message }, 500);
    if (member && event.recipient_id && event.recipient_id !== event.actor_id) recipients.add(event.recipient_id);
  } else {
    const { data, error: membershipsError } = await admin.from('travel_trip_memberships')
      .select('owner_id,member_id,trip_title').eq('trip_id', event.trip_id);
    if (membershipsError) return json({ error: membershipsError.message }, 500);
    memberships = data || [];
    for (const membership of memberships) {
      if (membership.owner_id !== event.actor_id) recipients.add(membership.owner_id);
      if (membership.member_id !== event.actor_id) recipients.add(membership.member_id);
    }
  }
  if (!recipients.size) {
    await admin.from('notification_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id);
    await finishPacking(true);
    return json({ ok: true, pushSent: false, reason: 'no_other_trip_members' });
  }

  const recipientIds = [...recipients];
  const { data: profiles, error: profilesError } = await admin.from('profiles')
    .select('id,friend_activity_notifications_enabled,trip_member_notifications_enabled,time_zone')
    .in('id', recipientIds);
  if (profilesError) return json({ error: profilesError.message }, 500);
  const enabled = new Set((profiles || []).filter((profile) => event.kind === 'memory_photos'
    ? profile.friend_activity_notifications_enabled !== false
    : profile.trip_member_notifications_enabled !== false).map((profile) => profile.id));
  const eligibleIds = recipientIds.filter((id) => enabled.has(id));
  if (!eligibleIds.length) {
    await admin.from('notification_events').update({ processed_at: new Date().toISOString() }).eq('id', event.id);
    await finishPacking(true);
    return json({ ok: true, pushSent: false, reason: 'disabled_by_recipient' });
  }

  const { data: actor } = await admin.from('profiles').select('display_name').eq('id', event.actor_id).maybeSingle();
  const { data: firstMemory } = event.kind === 'memory_photos'
    ? await admin.from('memory_book_entries').select('trip_title').eq('trip_id', event.trip_id).order('created_at', { ascending: false }).limit(1).maybeSingle()
    : { data: null };
  const { data: canonicalTrip } = event.kind === 'packing_assigned'
    ? await admin.from('shared_trips').select('title').eq('id', event.trip_id).maybeSingle()
    : { data: null };
  const tripTitle = canonicalTrip?.title || memberships?.find((membership) => membership.trip_title)?.trip_title || firstMemory?.trip_title || 'your trip';
  let count = Number(event.photo_count || 0);
  if (event.kind === 'memory_photos') {
    const since = new Date(new Date(event.created_at).getTime() - 10 * 60 * 1000).toISOString();
    const { data: pending } = await admin.from('notification_events').select('id,photo_count')
      .eq('kind', 'memory_photos').eq('actor_id', event.actor_id).eq('trip_id', event.trip_id)
      .is('processed_at', null).gte('created_at', since).lte('created_at', event.created_at);
    count = (pending || []).reduce((sum, item) => sum + Number(item.photo_count || 0), 0) || count;
  }
  const actorName = actor?.display_name || 'Someone';
  const body = event.kind === 'memory_photos'
    ? `${actorName} added ${count} ${count === 1 ? 'photo' : 'photos'} to the memory book`
    : event.kind === 'packing_assigned'
      ? `${actorName} gave you the task of packing ${event.item_title || 'an item'}`
      : `${actorName} joined ${tripTitle}`;
  const { data: tokens, error: tokensError } = await admin.from('push_tokens').select('expo_push_token,user_id,device_time_zone').in('user_id', eligibleIds);
  if (tokensError) return json({ error: tokensError.message }, 500);
  const now = new Date();
  const messages = (tokens || []).map((token) => ({
    to: token.expo_push_token,
    title: event.kind === 'memory_photos' ? 'Memory book update' : 'Trip update',
    body,
    sound: 'default',
    data: {
      tripId: event.trip_id,
      route: event.kind === 'memory_photos' ? 'memory-book' : 'trip',
      localTime: localTime(now, token.device_time_zone || 'UTC'),
      timeZone: token.device_time_zone || 'UTC',
    },
  }));
  let pushSent = false;
  if (messages.length) {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(messages),
    });
    if (!response.ok) {
      await finishPacking(false);
      return json({ error: `Expo push service returned ${response.status}.` }, 502);
    }
    const result = await response.json();
    pushSent = Array.isArray(result.data) && result.data.some((ticket: { status?: string }) => ticket.status === 'ok');
    if (!pushSent) {
      await finishPacking(false);
      return json({ error: 'Expo push service rejected the notification.' }, 502);
    }
  }
  const processedIds = event.kind === 'memory_photos'
    ? (await admin.from('notification_events').select('id').eq('kind', 'memory_photos').eq('actor_id', event.actor_id).eq('trip_id', event.trip_id).is('processed_at', null).gte('created_at', new Date(new Date(event.created_at).getTime() - 10 * 60 * 1000).toISOString())).data?.map((item) => item.id) || [event.id]
    : [event.id];
  if (processedIds.length) await admin.from('notification_events').update({ processed_at: new Date().toISOString() }).in('id', processedIds);
  await finishPacking(true);
  return json({ ok: true, pushSent, recipients: messages.length });
});
