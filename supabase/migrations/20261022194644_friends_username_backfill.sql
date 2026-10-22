-- Ensure every Auth user has a profile and a stable username.
-- Profiles are created lazily by the app today, so users can reach Friends
-- before a profile exists. The Auth trigger covers new users and the backfill
-- below covers users that already exist.

create or replace function public.profile_username_seed(p_display_name text, p_profile_id uuid)
returns text
language sql
immutable
set search_path = public
as $$
  select left(
    coalesce(
      nullif(trim(both '-' from regexp_replace(lower(coalesce(p_display_name, '')), '[^a-z0-9]+', '-', 'g')), ''),
      'traveler'
    ),
    29
  ) || '-' || substr(replace(p_profile_id::text, '-', ''), 1, 8);
$$;

revoke all on function public.profile_username_seed(text, uuid) from public, anon, authenticated;

create or replace function public.set_profile_username()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.username is null or trim(new.username) = '' then
    new.username := public.profile_username_seed(new.display_name, new.id);
  end if;
  return new;
end;
$$;

revoke all on function public.set_profile_username() from public, anon, authenticated;
drop trigger if exists profiles_set_username on public.profiles;
create trigger profiles_set_username
before insert on public.profiles
for each row execute function public.set_profile_username();

update public.profiles p
set username = public.profile_username_seed(p.display_name, p.id)
where p.username is null or trim(p.username) = '';

alter table public.profiles alter column username set not null;

create or replace function public.handle_new_user_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_name text := coalesce(
    nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
    'Traveler'
  );
begin
  insert into public.profiles(id, display_name, username)
  values (new.id, clean_name, public.profile_username_seed(clean_name, new.id))
  on conflict (id) do update
    set username = coalesce(nullif(trim(public.profiles.username), ''), excluded.username);
  return new;
end;
$$;

revoke all on function public.handle_new_user_profile() from public, anon, authenticated;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
after insert on auth.users
for each row execute function public.handle_new_user_profile();

insert into public.profiles(id, display_name, username)
select u.id,
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
    nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
    'Traveler'
  ),
  public.profile_username_seed(
    coalesce(
      nullif(trim(u.raw_user_meta_data ->> 'display_name'), ''),
      nullif(trim(u.raw_user_meta_data ->> 'name'), ''),
      'Traveler'
    ),
    u.id
  )
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

drop policy if exists "users read own or connected profiles" on public.profiles;
create policy "users read own or connected profiles" on public.profiles
for select to authenticated
using (
  public.profiles.id = auth.uid()
  or exists (
    select 1
    from public.friendships f
    where auth.uid() in (f.requester_id, f.addressee_id)
      and (f.requester_id = public.profiles.id or f.addressee_id = public.profiles.id)
  )
);

create or replace function public.ensure_my_profile(p_display_name text default 'Traveler')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  result jsonb;
  clean_name text := coalesce(nullif(trim(p_display_name), ''), 'Traveler');
begin
  if auth.uid() is null then raise exception 'Sign in is required'; end if;

  insert into public.profiles(id, display_name, username)
  values (auth.uid(), clean_name, public.profile_username_seed(clean_name, auth.uid()))
  on conflict (id) do update
    set display_name = case
      when nullif(trim(p_display_name), '') is null then public.profiles.display_name
      else excluded.display_name
    end,
    username = coalesce(nullif(trim(public.profiles.username), ''), excluded.username);

  select jsonb_build_object(
    'id', p.id,
    'display_name', p.display_name,
    'username', p.username,
    'bio', p.bio,
    'friend_code', p.friend_code,
    'memory_book_public', p.memory_book_public
  )
  into result
  from public.profiles p
  where p.id = auth.uid();
  return result;
end;
$$;

revoke all on function public.ensure_my_profile(text) from public, anon;
grant execute on function public.ensure_my_profile(text) to authenticated;
