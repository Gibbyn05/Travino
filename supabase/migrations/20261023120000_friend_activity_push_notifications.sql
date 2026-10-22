-- Friend activity push notifications.
-- Database inserts enqueue events. A Supabase Database Webhook should POST
-- INSERT payloads from notification_events to the friend-activity-notifications
-- Edge Function. The Edge Function uses the service role and Expo's push API.

create table if not exists public.push_tokens (
  expo_push_token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('ios', 'android')),
  device_time_zone text not null default 'UTC',
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_id on public.push_tokens(user_id);
alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from anon, authenticated;
grant select, insert, update, delete on public.push_tokens to authenticated;
drop policy if exists "users manage their push tokens" on public.push_tokens;
create policy "users manage their push tokens" on public.push_tokens for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

alter table public.profiles
  add column if not exists friend_activity_notifications_enabled boolean not null default true,
  add column if not exists trip_member_notifications_enabled boolean not null default true,
  add column if not exists time_zone text not null default 'UTC';

create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('memory_photos', 'trip_joined')),
  actor_id uuid not null references auth.users(id) on delete cascade,
  trip_id text not null,
  photo_count integer not null default 0 check (photo_count >= 0),
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
alter table public.travel_trip_memberships
  add column if not exists trip_title text not null default '',
  add column if not exists joined_via_invite boolean not null default false;
create index if not exists notification_events_pending on public.notification_events(kind, trip_id, actor_id, created_at)
  where processed_at is null;
alter table public.notification_events enable row level security;
revoke all on public.notification_events from anon, authenticated;

create or replace function public.enqueue_memory_photo_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.notification_events(kind, actor_id, trip_id, photo_count)
  values ('memory_photos', new.user_id, new.trip_id, 1);
  return new;
end;
$$;
revoke all on function public.enqueue_memory_photo_notification() from public, anon, authenticated;

drop trigger if exists memory_book_entry_notification on public.memory_book_entries;
create trigger memory_book_entry_notification
after insert on public.memory_book_entries
for each row execute function public.enqueue_memory_photo_notification();

create or replace function public.enqueue_trip_join_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not new.joined_via_invite then return new; end if;
  insert into public.notification_events(kind, actor_id, trip_id)
  values ('trip_joined', new.member_id, new.trip_id);
  return new;
end;
$$;
revoke all on function public.enqueue_trip_join_notification() from public, anon, authenticated;

drop trigger if exists trip_membership_notification on public.travel_trip_memberships;
create trigger trip_membership_notification
after insert on public.travel_trip_memberships
for each row execute function public.enqueue_trip_join_notification();
