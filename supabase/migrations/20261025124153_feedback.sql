create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('problem', 'feature')),
  title text not null,
  description text not null,
  created_at timestamptz not null default now()
);

alter table public.feedback enable row level security;

revoke all on table public.feedback from anon;
grant select, insert on table public.feedback to authenticated;

drop policy if exists "Users can insert their own feedback" on public.feedback;
create policy "Users can insert their own feedback"
  on public.feedback for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own feedback" on public.feedback;
create policy "Users can read their own feedback"
  on public.feedback for select
  to authenticated
  using ((select auth.uid()) = user_id);
