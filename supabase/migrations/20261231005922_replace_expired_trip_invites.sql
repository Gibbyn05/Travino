-- An unanswered invitation stays 'pending' after it expires, and the unique
-- index on pending invitations then blocks every new one to the same friend.
-- Close the expired invitation before creating its replacement.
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
  update public.shared_trip_member_invites set status = 'revoked', revoked_at = coalesce(revoked_at, now())
    where trip_id = p_trip_id and invitee_id = p_invitee_id and status = 'pending';
  insert into public.shared_trip_member_invites(trip_id, inviter_id, invitee_id)
  values (p_trip_id, auth.uid(), p_invitee_id)
  returning id into invite_id;
  return jsonb_build_object('id', invite_id, 'status', 'pending', 'deduplicated', false);
end;
$$;
revoke all on function public.create_shared_trip_member_invite(text, uuid) from public, anon;
grant execute on function public.create_shared_trip_member_invite(text, uuid) to authenticated;
