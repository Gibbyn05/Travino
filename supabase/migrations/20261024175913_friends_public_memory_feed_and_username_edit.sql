-- Narrow, read-only feed projection for accepted friends.
-- This migration is prepared locally only. It has not been applied remotely.
create or replace function public.friends_public_memory_feed()
returns table(
  friend_id uuid,
  friend_name text,
  friend_avatar_url text,
  trip_id text,
  trip_name text,
  object_path text,
  taken_on date,
  created_at timestamptz
)
language sql
stable
security invoker
set search_path = public
as $$
  select p.id, p.display_name, p.avatar_url,
    entry.trip_id, entry.trip_title, entry.object_path, entry.taken_on, entry.created_at
  from public.friendships f
  join public.profiles p on p.id = case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end
  join public.memory_book_entries entry on entry.user_id = p.id
  where auth.uid() in (f.requester_id, f.addressee_id)
    and f.status = 'accepted'
    and entry.book_public = true
  order by entry.created_at desc;
$$;
revoke all on function public.friends_public_memory_feed() from public, anon;
grant execute on function public.friends_public_memory_feed() to authenticated;

-- Update only the caller's handle. The profile row and its existing handle are
-- left untouched if validation or the unique index rejects the new value.
create or replace function public.update_my_username(p_username text)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare value text := lower(trim(coalesce(p_username, '')));
begin
  if auth.uid() is null then raise exception 'Sign in is required'; end if;
  if value !~ '^[a-z0-9]{3,20}$' then
    raise exception 'Traveler handle must be 3 to 20 lowercase letters or numbers';
  end if;
  update public.profiles set username = value where id = auth.uid();
  if not found then raise exception 'Profile is not ready yet'; end if;
  return value;
end;
$$;
revoke all on function public.update_my_username(text) from public, anon;
grant execute on function public.update_my_username(text) to authenticated;
