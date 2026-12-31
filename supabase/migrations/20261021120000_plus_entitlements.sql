alter table public.profiles
  add column if not exists plan text not null default 'free',
  add column if not exists plan_expires_at timestamptz;

alter table public.profiles
  drop constraint if exists profiles_plan_check;

alter table public.profiles
  add constraint profiles_plan_check check (plan in ('free', 'plus'));

create index if not exists profiles_plan_expires_at_idx
  on public.profiles (plan, plan_expires_at);
