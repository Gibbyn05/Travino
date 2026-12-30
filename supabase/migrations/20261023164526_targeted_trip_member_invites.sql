-- Targeted friend invitations are pending until the recipient explicitly
-- accepts. Directly adding an existing friend is intentionally not supported.
create table if not exists public.shared_trip_member_invites (
  id uuid primary key default gen_random_uuid(),
  trip_id text not null references public.shared_trips(id) on delete cascade,
  inviter_id uuid not null references auth.users(id) on delete cascade,
  invitee_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '7 days'),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  revoked_at timestamptz,
  check (inviter_id <> invitee_id)
);
create index if not exists shared_trip_member_invites_invitee_idx
  on public.shared_trip_member_invites(invitee_id, status, created_at desc);
create index if not exists shared_trip_member_invites_trip_idx
  on public.shared_trip_member_invites(trip_id, status, created_at desc);
create unique index if not exists shared_trip_member_invites_pending_unique
  on public.shared_trip_member_invites(trip_id, invitee_id)
  where status = 'pending';
alter table public.shared_trip_member_invites enable row level security;
revoke all on public.shared_trip_member_invites from anon, authenticated;
grant select on public.shared_trip_member_invites to authenticated;
drop policy if exists shared_trip_member_invites_participant_select on public.shared_trip_member_invites;
create policy shared_trip_member_invites_participant_select
  on public.shared_trip_member_invites for select to authenticated
  using (inviter_id = auth.uid() or invitee_id = auth.uid());

create or replace function public.create_shared_trip_member_invite(p_trip_id text, p_invitee_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare existing public.shared_trip_member_invites%rowtype;
declare invite_id uuid;
begin
  if auth.uid() is null or not public.is_shared_trip_owner(p_trip_id) then
    raise exception 'not authorized';
  end if;
  if p_invitee_id is null or p_invitee_id = auth.uid() then
    raise exception 'invalid invite target';
  end if;
  if not public.are_friends(auth.uid(), p_invitee_id) then
    raise exception 'You can only invite an accepted friend';
  end if;
  if exists (select 1 from public.shared_trip_members where trip_id = p_trip_id and user_id = p_invitee_id and status = 'active') then
    raise exception 'This friend is already a member';
  end if;
  select * into existing from public.shared_trip_member_invites
    where trip_id = p_trip_id and invitee_id = p_invitee_id and status = 'pending'
    and expires_at > now() and revoked_at is null
    order by created_at desc limit 1;
  if existing.id is not null then
    return jsonb_build_object('id', existing.id, 'status', existing.status, 'deduplicated', true);
  end if;
  insert into public.shared_trip_member_invites(trip_id, inviter_id, invitee_id)
  values (p_trip_id, auth.uid(), p_invitee_id)
  returning id into invite_id;
  return jsonb_build_object('id', invite_id, 'status', 'pending', 'deduplicated', false);
end;
$$;
revoke all on function public.create_shared_trip_member_invite(text, uuid) from public, anon;
grant execute on function public.create_shared_trip_member_invite(text, uuid) to authenticated;

create or replace function public.respond_to_shared_trip_member_invite(p_invite_id uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare invite_row public.shared_trip_member_invites%rowtype;
declare trip_owner uuid;
begin
  select * into invite_row from public.shared_trip_member_invites
    where id = p_invite_id and invitee_id = auth.uid() for update;
  if invite_row.id is null then raise exception 'invite not found'; end if;
  if invite_row.status <> 'pending' or invite_row.revoked_at is not null or invite_row.expires_at <= now() then
    raise exception 'invite is no longer available';
  end if;
  if not public.are_friends(invite_row.inviter_id, auth.uid()) then
    raise exception 'You are no longer friends with the inviter';
  end if;
  if exists (select 1 from public.shared_trip_members where trip_id = invite_row.trip_id and user_id = auth.uid() and status = 'removed' and removed_at >= invite_row.created_at) then
    raise exception 'membership was removed; ask the owner for a new invite';
  end if;
  if not p_accept then
    update public.shared_trip_member_invites set status = 'declined', responded_at = now() where id = invite_row.id;
    return jsonb_build_object('trip_id', invite_row.trip_id, 'status', 'declined');
  end if;
  select owner_id into trip_owner from public.shared_trips where id = invite_row.trip_id;
  if trip_owner is null then raise exception 'trip not found'; end if;
  insert into public.shared_trip_members(trip_id, user_id, role, status)
    values (invite_row.trip_id, auth.uid(), 'member', 'active')
    on conflict (trip_id, user_id) do update set status = 'active', removed_at = null;
  update public.shared_trip_member_invites set status = 'accepted', responded_at = now() where id = invite_row.id;
  insert into public.shared_trip_events(event_key, kind, trip_id, actor_id)
    values ('targeted-member-joined:' || invite_row.id, 'member_joined', invite_row.trip_id, auth.uid())
    on conflict do nothing;
  return jsonb_build_object('trip_id', invite_row.trip_id, 'status', 'accepted');
end;
$$;
revoke all on function public.respond_to_shared_trip_member_invite(uuid, boolean) from public, anon;
grant execute on function public.respond_to_shared_trip_member_invite(uuid, boolean) to authenticated;

create or replace function public.revoke_shared_trip_member_invite(p_invite_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare trip_key text;
begin
  select trip_id into trip_key from public.shared_trip_member_invites where id = p_invite_id and inviter_id = auth.uid();
  if trip_key is null or not public.is_shared_trip_owner(trip_key) then raise exception 'not authorized'; end if;
  update public.shared_trip_member_invites set status = 'revoked', revoked_at = now(), responded_at = now()
    where id = p_invite_id and status = 'pending';
end;
$$;
revoke all on function public.revoke_shared_trip_member_invite(uuid) from public, anon;
grant execute on function public.revoke_shared_trip_member_invite(uuid) to authenticated;

create or replace function public.list_my_shared_trip_member_invites()
returns table(id uuid, trip_id text, trip_title text, inviter_id uuid, inviter_name text, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select i.id, i.trip_id, t.title, i.inviter_id, coalesce(p.display_name, 'A friend'), i.expires_at
  from public.shared_trip_member_invites i
  join public.shared_trips t on t.id = i.trip_id
  left join public.profiles p on p.id = i.inviter_id
  where i.invitee_id = auth.uid() and i.status = 'pending' and i.revoked_at is null and i.expires_at > now()
  order by i.created_at desc;
$$;
revoke all on function public.list_my_shared_trip_member_invites() from public, anon;
grant execute on function public.list_my_shared_trip_member_invites() to authenticated;
