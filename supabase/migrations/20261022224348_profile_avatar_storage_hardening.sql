-- Profile avatars must work for signed-in and anonymous Supabase users.
-- Anonymous users use the authenticated Postgres role, so the ownership
-- predicate remains auth.uid(), never a user-controlled value.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-avatars', 'profile-avatars', true, 2097152, array['image/jpeg']::text[])
on conflict (id) do update set
  name = excluded.name,
  public = true,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "profile avatars owner insert v2" on storage.objects;
drop policy if exists "profile avatars owner select v2" on storage.objects;
drop policy if exists "profile avatars owner update v2" on storage.objects;
drop policy if exists "profile avatars owner delete v2" on storage.objects;

create policy "profile avatars owner insert v2"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "profile avatars owner select v2"
on storage.objects for select to authenticated
using (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "profile avatars owner update v2"
on storage.objects for update to authenticated
using (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
)
with check (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "profile avatars owner delete v2"
on storage.objects for delete to authenticated
using (
  bucket_id = 'profile-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

alter table public.profiles enable row level security;
grant select, insert, update on public.profiles to authenticated;

drop policy if exists "profiles avatar owner update v2" on public.profiles;
create policy "profiles avatar owner update v2"
on public.profiles for update to authenticated
using ((select auth.uid()) = id)
with check ((select auth.uid()) = id);

-- These owner policies make the profile dependency explicit. The existing
-- broader signed-in SELECT policy may remain in place for friend discovery.
drop policy if exists "profiles owner insert v2" on public.profiles;
create policy "profiles owner insert v2"
on public.profiles for insert to authenticated
with check ((select auth.uid()) = id);

drop policy if exists "profiles owner select v2" on public.profiles;
create policy "profiles owner select v2"
on public.profiles for select to authenticated
using ((select auth.uid()) = id);
