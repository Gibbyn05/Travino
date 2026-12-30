-- Local-only delivery claim for packing notification events.
-- A short lease prevents concurrent workers from delivering the same event
-- while allowing a crashed worker to be recovered after the lease expires.
alter table public.notification_events
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_token uuid;

create or replace function public.claim_notification_event(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  claim uuid := gen_random_uuid();
begin
  with candidate as (
    select id
    from public.notification_events
    where id = p_id
      and processed_at is null
      and (claimed_at is null or claimed_at < now() - interval '10 minutes')
    for update skip locked
  )
  update public.notification_events event
  set claimed_at = now(), claim_token = claim
  from candidate
  where event.id = candidate.id;

  if found then
    return claim;
  end if;
  return null;
end;
$$;

create or replace function public.finish_notification_event(
  p_id uuid,
  p_claim_token uuid,
  p_succeeded boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.notification_events
  set processed_at = case when p_succeeded then now() else null end,
      claimed_at = null,
      claim_token = null
  where id = p_id and claim_token = p_claim_token;
  return found;
end;
$$;

revoke all on function public.claim_notification_event(uuid) from public, anon, authenticated;
revoke all on function public.finish_notification_event(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.claim_notification_event(uuid) to service_role;
grant execute on function public.finish_notification_event(uuid, uuid, boolean) to service_role;
