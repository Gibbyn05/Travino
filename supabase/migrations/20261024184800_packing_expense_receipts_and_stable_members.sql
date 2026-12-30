-- Additive local-only preparation for receipt-backed expenses and stable member IDs.
-- Existing display-name columns remain for backwards compatibility with v1 rows.
alter table public.trip_expenses
  add column if not exists paid_by_id uuid references auth.users(id) on delete set null,
  add column if not exists shared_by_ids jsonb not null default '[]'::jsonb,
  add column if not exists receipt_path text,
  add column if not exists receipt_currency text,
  add column if not exists receipt_amount numeric(12, 2),
  add column if not exists conversion_rate numeric(18, 8),
  add column if not exists conversion_note text;

alter table public.trip_expenses
  drop constraint if exists trip_expenses_shared_by_ids_array,
  add constraint trip_expenses_shared_by_ids_array check (jsonb_typeof(shared_by_ids) = 'array');

create index if not exists trip_expenses_paid_by_id_idx on public.trip_expenses(paid_by_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-receipts', 'trip-receipts', false, 5242880, array['image/jpeg']::text[])
on conflict (id) do update set public = false, file_size_limit = 5242880, allowed_mime_types = array['image/jpeg']::text[];

drop policy if exists "trip receipt members read" on storage.objects;
create policy "trip receipt members read" on storage.objects for select to authenticated
  using (
    bucket_id = 'trip-receipts'
    and public.is_shared_trip_member((storage.foldername(name))[2])
  );

drop policy if exists "trip receipt members upload" on storage.objects;
create policy "trip receipt members upload" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'trip-receipts'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.is_shared_trip_member((storage.foldername(name))[2])
  );

drop policy if exists "trip receipt owners update" on storage.objects;
create policy "trip receipt owners update" on storage.objects for update to authenticated
  using (bucket_id = 'trip-receipts' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'trip-receipts' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "trip receipt owners delete" on storage.objects;
create policy "trip receipt owners delete" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-receipts' and (storage.foldername(name))[1] = auth.uid()::text);
