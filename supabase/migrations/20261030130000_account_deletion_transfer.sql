-- Local draft only. This migration is not applied remotely.
-- It transfers only shared-trip ownership. created_by rows and Storage files
-- remain owned by their original account and are handled by delete-account.
alter table public.account_deletion_jobs
  add column if not exists transfer_plan jsonb not null default '[]'::jsonb;

alter table public.account_deletion_jobs
  drop constraint if exists account_deletion_jobs_transfer_plan_array;
alter table public.account_deletion_jobs
  add constraint account_deletion_jobs_transfer_plan_array
  check (jsonb_typeof(transfer_plan) = 'array');

drop function if exists public.claim_account_deletion(uuid, uuid, timestamptz);

create function public.claim_account_deletion(
  p_user_id uuid,
  p_claim_token uuid,
  p_transfer_plan jsonb default '[]'::jsonb,
  p_now timestamptz default now()
)
returns table(status text, phase text, claim_token uuid, transfer_plan jsonb)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.account_deletion_jobs(user_id, transfer_plan)
  values (p_user_id, case when jsonb_typeof(p_transfer_plan) = 'array' then p_transfer_plan else '[]'::jsonb end)
  on conflict (user_id) do nothing;

  update public.account_deletion_jobs j
  set status = 'running', claim_token = p_claim_token,
      claim_expires_at = p_now + interval '5 minutes',
      updated_at = p_now,
      last_error = null,
      transfer_plan = case when jsonb_typeof(p_transfer_plan) = 'array' and jsonb_array_length(p_transfer_plan) > 0 then p_transfer_plan else j.transfer_plan end
  where j.user_id = p_user_id
    and j.status <> 'completed'
    and (j.status <> 'running' or j.claim_expires_at is null or j.claim_expires_at < p_now);

  return query
    select j.status, j.phase, j.claim_token, j.transfer_plan
    from public.account_deletion_jobs j
    where j.user_id = p_user_id;
end;
$$;

revoke all on function public.claim_account_deletion(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_account_deletion(uuid, uuid, jsonb, timestamptz) to service_role;

create or replace function public.transfer_shared_trip_owner(
  p_trip_id text,
  p_from_user_id uuid,
  p_to_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare current_owner uuid;
begin
  select owner_id into current_owner
  from public.shared_trips
  where id = p_trip_id
  for update;
  if current_owner is null then raise exception 'trip not found'; end if;
  if current_owner = p_to_user_id then return true; end if;
  if current_owner <> p_from_user_id then raise exception 'trip ownership changed'; end if;
  if not exists (
    select 1 from public.shared_trip_members
    where trip_id = p_trip_id and user_id = p_to_user_id and status = 'active' and role = 'member'
  ) then raise exception 'recipient is not an active member'; end if;

  update public.shared_trip_members
  set role = 'member'
  where trip_id = p_trip_id and user_id = p_from_user_id and status = 'active' and role = 'owner';
  if not found then raise exception 'owner membership not found'; end if;
  update public.shared_trip_members
  set role = 'owner'
  where trip_id = p_trip_id and user_id = p_to_user_id and status = 'active';
  update public.shared_trips set owner_id = p_to_user_id, updated_at = now() where id = p_trip_id;
  return true;
end;
$$;

revoke all on function public.transfer_shared_trip_owner(text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.transfer_shared_trip_owner(text, uuid, uuid) to service_role;

