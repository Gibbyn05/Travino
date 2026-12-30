-- Stage 1 canonical shared-trip data. This migration is intentionally additive.
-- It does not delete or overwrite travel_states and is not deployed by this task.
create extension if not exists pgcrypto;

create table if not exists public.shared_trips (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  city text not null default '',
  country text not null default '',
  start_date date not null,
  end_date date not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table if not exists public.shared_trip_members (
  trip_id text not null references public.shared_trips(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'member')),
  status text not null default 'active' check (status in ('active', 'removed')),
  joined_at timestamptz not null default now(),
  removed_at timestamptz,
  primary key (trip_id, user_id)
);

create table if not exists public.shared_trip_activities (
  id text primary key,
  trip_id text not null references public.shared_trips(id) on delete cascade,
  payload jsonb not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.shared_trip_packing_items (
  id text primary key,
  trip_id text not null references public.shared_trips(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 160),
  category text not null default 'Other',
  completed boolean not null default false,
  visibility text not null default 'private' check (visibility in ('private', 'shared')),
  assigned_to uuid references auth.users(id) on delete set null,
  created_by uuid not null references auth.users(id) on delete cascade,
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (visibility = 'shared' or assigned_to is null or assigned_to = created_by)
);

create table if not exists public.shared_trip_invites (
  id uuid primary key default gen_random_uuid(),
  trip_id text not null references public.shared_trips(id) on delete cascade,
  token_hash text not null unique,
  invited_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.shared_trip_events (
  id uuid primary key default gen_random_uuid(),
  event_key text not null unique,
  kind text not null check (kind in ('shared_packing_added', 'member_joined')),
  trip_id text not null references public.shared_trips(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  item_id text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

create index if not exists shared_trip_members_user_idx on public.shared_trip_members(user_id, status);
create index if not exists shared_trip_activities_trip_idx on public.shared_trip_activities(trip_id, updated_at desc);
create index if not exists shared_trip_packing_trip_idx on public.shared_trip_packing_items(trip_id, updated_at desc);
create index if not exists shared_trip_invites_trip_idx on public.shared_trip_invites(trip_id, expires_at);

create or replace function public.is_shared_trip_member(p_trip_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shared_trip_members m where m.trip_id = p_trip_id and m.user_id = auth.uid() and m.status = 'active');
$$;
create or replace function public.is_shared_trip_owner(p_trip_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shared_trips t where t.id = p_trip_id and t.owner_id = auth.uid());
$$;
revoke all on function public.is_shared_trip_member(text), public.is_shared_trip_owner(text) from public, anon;
grant execute on function public.is_shared_trip_member(text), public.is_shared_trip_owner(text) to authenticated;

alter table public.shared_trips enable row level security;
alter table public.shared_trip_members enable row level security;
alter table public.shared_trip_activities enable row level security;
alter table public.shared_trip_packing_items enable row level security;
alter table public.shared_trip_invites enable row level security;
alter table public.shared_trip_events enable row level security;
grant select, insert, update, delete on public.shared_trips, public.shared_trip_members, public.shared_trip_activities, public.shared_trip_packing_items, public.shared_trip_invites, public.shared_trip_events to authenticated;

drop policy if exists shared_trips_member_select on public.shared_trips;
create policy shared_trips_member_select on public.shared_trips for select to authenticated using (public.is_shared_trip_member(id));
drop policy if exists shared_trips_owner_insert on public.shared_trips;
create policy shared_trips_owner_insert on public.shared_trips for insert to authenticated with check (owner_id = auth.uid());
drop policy if exists shared_trips_owner_update on public.shared_trips;
create policy shared_trips_owner_update on public.shared_trips for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists shared_trips_owner_delete on public.shared_trips;
create policy shared_trips_owner_delete on public.shared_trips for delete to authenticated using (owner_id = auth.uid());

drop policy if exists shared_trip_members_select on public.shared_trip_members;
create policy shared_trip_members_select on public.shared_trip_members for select to authenticated using (public.is_shared_trip_member(trip_id) or public.is_shared_trip_owner(trip_id));
drop policy if exists shared_trip_members_owner_write on public.shared_trip_members;
create policy shared_trip_members_owner_write on public.shared_trip_members for all to authenticated using (public.is_shared_trip_owner(trip_id)) with check (public.is_shared_trip_owner(trip_id));

drop policy if exists shared_trip_activities_member_access on public.shared_trip_activities;
create policy shared_trip_activities_member_access on public.shared_trip_activities for all to authenticated using (public.is_shared_trip_member(trip_id)) with check (public.is_shared_trip_member(trip_id) and created_by = auth.uid());

drop policy if exists shared_trip_packing_private_select on public.shared_trip_packing_items;
create policy shared_trip_packing_private_select on public.shared_trip_packing_items for select to authenticated using (public.is_shared_trip_member(trip_id) and (visibility = 'shared' or created_by = auth.uid()));
drop policy if exists shared_trip_packing_private_insert on public.shared_trip_packing_items;
create policy shared_trip_packing_private_insert on public.shared_trip_packing_items for insert to authenticated with check (public.is_shared_trip_member(trip_id) and created_by = auth.uid() and (visibility = 'shared' or (visibility = 'private' and assigned_to is null)));
drop policy if exists shared_trip_packing_private_update on public.shared_trip_packing_items;
create policy shared_trip_packing_private_update on public.shared_trip_packing_items for update to authenticated using (public.is_shared_trip_member(trip_id) and (visibility = 'shared' or created_by = auth.uid())) with check (public.is_shared_trip_member(trip_id) and (visibility = 'shared' or created_by = auth.uid()));
drop policy if exists shared_trip_packing_private_delete on public.shared_trip_packing_items;
create policy shared_trip_packing_private_delete on public.shared_trip_packing_items for delete to authenticated using (public.is_shared_trip_member(trip_id) and created_by = auth.uid());

create or replace function public.protect_shared_trip_item_identity()
returns trigger language plpgsql as $$
begin
  if new.trip_id <> old.trip_id or new.created_by <> old.created_by then
    raise exception 'trip and creator are immutable';
  end if;
  return new;
end; $$;
drop trigger if exists shared_trip_packing_identity on public.shared_trip_packing_items;
create trigger shared_trip_packing_identity before update on public.shared_trip_packing_items for each row execute function public.protect_shared_trip_item_identity();
revoke all on function public.protect_shared_trip_item_identity() from public, anon, authenticated;

drop policy if exists shared_trip_invites_owner_access on public.shared_trip_invites;
create policy shared_trip_invites_owner_access on public.shared_trip_invites for all to authenticated using (public.is_shared_trip_owner(trip_id)) with check (public.is_shared_trip_owner(trip_id));
drop policy if exists shared_trip_events_member_select on public.shared_trip_events;
create policy shared_trip_events_member_select on public.shared_trip_events for select to authenticated using (public.is_shared_trip_member(trip_id));

-- Safe backfill: only inserts IDs that are not already canonical and never
-- mutates or deletes the legacy travel_states payload.
insert into public.shared_trips (id, owner_id, title, city, country, start_date, end_date, payload, created_at, updated_at)
select trip->>'id', ts.user_id, coalesce(trip->>'title','Trip'), coalesce(trip->>'city',''), coalesce(trip->>'country',''), (trip->>'startDate')::date, (trip->>'endDate')::date, trip, now(), now()
from public.travel_states ts cross join lateral jsonb_array_elements(coalesce(ts.payload->'trips','[]'::jsonb)) trip
where nullif(trip->>'id','') is not null and (trip->>'startDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and (trip->>'endDate') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
on conflict (id) do nothing;

insert into public.shared_trip_members (trip_id, user_id, role)
select t.id, t.owner_id, 'owner' from public.shared_trips t on conflict do nothing;
insert into public.shared_trip_members (trip_id, user_id, role)
select t.id, members.value::uuid, 'member'
from public.shared_trips t cross join lateral jsonb_each_text(coalesce(t.payload->'memberAccountIds','{}'::jsonb)) members
where members.value ~* '^[0-9a-f-]{36}$' and members.value::uuid <> t.owner_id
on conflict (trip_id,user_id) do nothing;

insert into public.shared_trip_activities (id, trip_id, payload, created_by)
select activity->>'id', t.id, activity, t.owner_id
from public.shared_trips t cross join lateral jsonb_array_elements(coalesce(t.payload->'activities','[]'::jsonb)) activity
where nullif(activity->>'id','') is not null on conflict do nothing;
insert into public.shared_trip_packing_items (id, trip_id, title, category, completed, visibility, created_by)
select item->>'id', t.id, coalesce(item->>'title','Item'), coalesce(item->>'category','Other'), coalesce((item->>'done')::boolean,false), 'private', t.owner_id
from public.shared_trips t cross join lateral jsonb_array_elements(coalesce(t.payload->'packing','[]'::jsonb)) item
where nullif(item->>'id','') is not null on conflict do nothing;

create or replace function public.create_shared_trip_invite(p_trip_id text, p_token text, p_expires_at timestamptz)
returns jsonb language plpgsql security definer set search_path = public as $$
declare result jsonb;
begin
  if auth.uid() is null or not public.is_shared_trip_owner(p_trip_id) then raise exception 'not authorized'; end if;
  if length(trim(p_token)) < 32 or p_expires_at <= now() then raise exception 'invalid invite'; end if;
  insert into public.shared_trip_invites(trip_id, token_hash, invited_by, expires_at)
  values (p_trip_id, encode(extensions.digest(p_token, 'sha256'::text),'hex'), auth.uid(), p_expires_at);
  select jsonb_build_object('trip_id', p_trip_id, 'expires_at', p_expires_at) into result;
  return result;
end; $$;
revoke all on function public.create_shared_trip_invite(text,text,timestamptz) from public, anon;
grant execute on function public.create_shared_trip_invite(text,text,timestamptz) to authenticated;

create or replace function public.accept_shared_trip_invite(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare invite_row public.shared_trip_invites%rowtype;
begin
  if auth.uid() is null then raise exception 'sign in required'; end if;
  select * into invite_row from public.shared_trip_invites where token_hash = encode(extensions.digest(p_token, 'sha256'::text),'hex') for update;
  if invite_row.id is null or invite_row.revoked_at is not null or invite_row.expires_at <= now() then raise exception 'invite expired or revoked'; end if;
  if invite_row.invited_by = auth.uid() then raise exception 'owner cannot join own trip'; end if;
  if exists (
    select 1 from public.shared_trip_members m
    where m.trip_id = invite_row.trip_id and m.user_id = auth.uid()
      and m.status = 'removed' and invite_row.created_at < coalesce(m.removed_at, now())
  ) then raise exception 'membership was removed; ask the owner for a new invite'; end if;
  insert into public.shared_trip_members(trip_id,user_id,role,status) values (invite_row.trip_id,auth.uid(),'member','active')
    on conflict (trip_id,user_id) do update set status='active', removed_at=null;
  update public.shared_trip_invites set accepted_by=auth.uid(), accepted_at=coalesce(accepted_at,now()) where id=invite_row.id;
  insert into public.shared_trip_events(event_key,kind,trip_id,actor_id) values ('member_joined:'||invite_row.id,'member_joined',invite_row.trip_id,auth.uid()) on conflict do nothing;
  return jsonb_build_object('trip_id', invite_row.trip_id);
end; $$;
revoke all on function public.accept_shared_trip_invite(text) from public, anon;
grant execute on function public.accept_shared_trip_invite(text) to authenticated;

create or replace function public.revoke_shared_trip_invite(p_invite_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare trip_key text;
begin
  select trip_id into trip_key from public.shared_trip_invites where id = p_invite_id;
  if trip_key is null or not public.is_shared_trip_owner(trip_key) then raise exception 'not authorized'; end if;
  update public.shared_trip_invites set revoked_at=coalesce(revoked_at,now()) where id=p_invite_id;
end;
$$;
revoke all on function public.revoke_shared_trip_invite(uuid) from public, anon;
grant execute on function public.revoke_shared_trip_invite(uuid) to authenticated;

create or replace function public.remove_shared_trip_member(p_trip_id text, p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_shared_trip_owner(p_trip_id) or p_user_id = auth.uid() then raise exception 'not authorized'; end if;
  update public.shared_trip_members set status='removed', removed_at=now() where trip_id=p_trip_id and user_id=p_user_id and role='member';
  update public.shared_trip_invites set revoked_at=coalesce(revoked_at,now()) where trip_id=p_trip_id and accepted_by=p_user_id and revoked_at is null;
end; $$;
revoke all on function public.remove_shared_trip_member(text,uuid) from public, anon;
grant execute on function public.remove_shared_trip_member(text,uuid) to authenticated;

create or replace function public.enqueue_shared_packing_event()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.visibility = 'shared' and new.deleted_at is null then
    insert into public.shared_trip_events(event_key,kind,trip_id,actor_id,item_id) values ('packing:'||new.id,'shared_packing_added',new.trip_id,new.created_by,new.id) on conflict do nothing;
  end if;
  return new;
end; $$;
drop trigger if exists shared_packing_event on public.shared_trip_packing_items;
create trigger shared_packing_event after insert on public.shared_trip_packing_items for each row execute function public.enqueue_shared_packing_event();
revoke all on function public.enqueue_shared_packing_event() from public, anon, authenticated;
