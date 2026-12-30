-- Stage 2 durable worker contract. This is additive and is not deployed by this task.
alter table public.shared_trip_events
  add column if not exists attempts integer not null default 0,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_token uuid,
  add column if not exists failed_at timestamptz,
  add column if not exists last_error text;

create index if not exists shared_trip_events_worker_idx
  on public.shared_trip_events(next_attempt_at, created_at)
  where processed_at is null and failed_at is null;

create or replace function public.claim_shared_trip_events(p_limit integer default 20)
returns setof public.shared_trip_events
language plpgsql security definer set search_path = public as $$
declare claim uuid := gen_random_uuid();
begin
  return query
  with candidates as (
    select id
    from public.shared_trip_events
    where processed_at is null
      and failed_at is null
      and next_attempt_at <= now()
      and (claimed_at is null or claimed_at < now() - interval '10 minutes')
    order by created_at
    for update skip locked
    limit greatest(1, least(coalesce(p_limit, 20), 100))
  )
  update public.shared_trip_events e
  set claimed_at = now(), claim_token = claim, attempts = e.attempts + 1
  from candidates c
  where e.id = c.id
  returning e.*;
end;
$$;
revoke all on function public.claim_shared_trip_events(integer) from public, anon, authenticated;
grant execute on function public.claim_shared_trip_events(integer) to service_role;

create or replace function public.finish_shared_trip_event(
  p_id uuid,
  p_claim_token uuid,
  p_succeeded boolean,
  p_error text default null,
  p_retry_at timestamptz default null
)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.shared_trip_events
  set processed_at = case when p_succeeded then now() else null end,
      claimed_at = null,
      claim_token = null,
      failed_at = case when not p_succeeded and attempts >= 8 then now() else null end,
      next_attempt_at = coalesce(p_retry_at, now() + interval '5 minutes'),
      last_error = case when p_succeeded then null else left(coalesce(p_error, 'delivery failed'), 500) end
  where id = p_id and claim_token = p_claim_token;
  return found;
end;
$$;
revoke all on function public.finish_shared_trip_event(uuid, uuid, boolean, text, timestamptz) from public, anon, authenticated;
grant execute on function public.finish_shared_trip_event(uuid, uuid, boolean, text, timestamptz) to service_role;
