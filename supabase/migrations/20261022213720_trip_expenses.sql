-- v1 shared trip expense tracking. The trip id is the owner's id, or the
-- sharedTripId carried by an invited member's local copy.
create table if not exists public.trip_expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id text not null,
  title text not null check (char_length(trim(title)) between 1 and 120),
  amount numeric(12, 2) not null check (amount > 0),
  currency text not null default 'NOK' check (currency ~ '^[A-Z]{3}$'),
  paid_by text not null check (char_length(trim(paid_by)) between 1 and 100),
  shared_by jsonb not null check (jsonb_typeof(shared_by) = 'array' and jsonb_array_length(shared_by) > 0),
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists trip_expenses_trip_created on public.trip_expenses(trip_id, created_at desc);
alter table public.trip_expenses enable row level security;
revoke all on public.trip_expenses from anon;
grant select, insert, update, delete on public.trip_expenses to authenticated;

-- A member's account id is stored in the owner's travel state under
-- trips[].memberAccountIds. This narrowly scoped helper only returns a
-- boolean and does not expose the owner's state to the caller.
create or replace function public.user_can_access_trip_expenses(p_trip_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and exists (
    select 1
    from public.travel_states ts
    cross join lateral jsonb_array_elements(coalesce(ts.payload->'trips', '[]'::jsonb)) trip
    where (
        (ts.user_id = auth.uid() and (trip->>'id' = p_trip_id or trip->>'sharedTripId' = p_trip_id))
        or exists (
          select 1 from jsonb_each_text(coalesce(trip->'memberAccountIds', '{}'::jsonb)) member
          where member.value = auth.uid()::text
        )
      )
  );
$$;
revoke all on function public.user_can_access_trip_expenses(text) from public, anon;
grant execute on function public.user_can_access_trip_expenses(text) to authenticated;

drop policy if exists "trip members read expenses" on public.trip_expenses;
drop policy if exists "trip members create expenses" on public.trip_expenses;
drop policy if exists "trip members update expenses" on public.trip_expenses;
drop policy if exists "trip members delete expenses" on public.trip_expenses;
create policy "trip members read expenses" on public.trip_expenses
  for select to authenticated using (public.user_can_access_trip_expenses(trip_id));
create policy "trip members create expenses" on public.trip_expenses
  for insert to authenticated
  with check (created_by = auth.uid() and public.user_can_access_trip_expenses(trip_id));
create policy "trip members update expenses" on public.trip_expenses
  for update to authenticated
  using (public.user_can_access_trip_expenses(trip_id))
  with check (public.user_can_access_trip_expenses(trip_id));
create policy "trip members delete expenses" on public.trip_expenses
  for delete to authenticated using (public.user_can_access_trip_expenses(trip_id));
