-- Local draft only. Do not apply remotely until the deletion contract is approved.
-- The row intentionally has no auth.users foreign key so it survives a final
-- auth deletion and can be inspected by an authorized operator after a lost response.
create table if not exists public.account_deletion_jobs (
  user_id uuid primary key,
  status text not null default 'pending' check (status in ('pending', 'running', 'failed', 'completed')),
  phase text not null default 'preflight',
  claim_token uuid,
  claim_expires_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.account_deletion_jobs enable row level security;
revoke all on table public.account_deletion_jobs from public, anon, authenticated;
grant select, insert, update on table public.account_deletion_jobs to service_role;

create or replace function public.claim_account_deletion(
  p_user_id uuid,
  p_claim_token uuid,
  p_now timestamptz default now()
)
returns table(status text, phase text, claim_token uuid)
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  insert into public.account_deletion_jobs(user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;

  update public.account_deletion_jobs j
  set status = 'running', claim_token = p_claim_token,
      claim_expires_at = p_now + interval '5 minutes',
      updated_at = p_now, last_error = null
  where j.user_id = p_user_id
    and j.status <> 'completed'
    and (j.status <> 'running' or j.claim_expires_at is null or j.claim_expires_at < p_now);

  return query
    select j.status, j.phase, j.claim_token
    from public.account_deletion_jobs j
    where j.user_id = p_user_id;
end;
$$;

create or replace function public.record_account_deletion_phase(
  p_user_id uuid,
  p_claim_token uuid,
  p_phase text,
  p_status text default 'running',
  p_error text default null
)
returns boolean
language sql
security definer
set search_path = pg_catalog, public
as $$
  with updated as (
    update public.account_deletion_jobs
    set phase = p_phase, status = p_status, last_error = p_error,
        updated_at = now(),
        claim_expires_at = case when p_status = 'running' then now() + interval '5 minutes' else null end,
        completed_at = case when p_status = 'completed' then now() else completed_at end
    where user_id = p_user_id and claim_token = p_claim_token
    returning 1
  )
  select exists(select 1 from updated);
$$;

revoke all on function public.claim_account_deletion(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.record_account_deletion_phase(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.claim_account_deletion(uuid, uuid, timestamptz) to service_role;
grant execute on function public.record_account_deletion_phase(uuid, uuid, text, text, text) to service_role;
