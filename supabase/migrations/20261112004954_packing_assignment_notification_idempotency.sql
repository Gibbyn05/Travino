-- Local draft only. This migration makes the legacy direct packing notification
-- path converge on the canonical notification_events pipeline.
alter table public.notification_events
  add column if not exists packing_item_id text,
  add column if not exists assignment_updated_at timestamptz,
  add column if not exists dedupe_key text;

alter table public.shared_trip_packing_items
  add column if not exists assignment_version integer not null default 0;

create unique index if not exists notification_events_packing_assignment_dedupe_idx
  on public.notification_events(dedupe_key)
  where kind = 'packing_assigned' and dedupe_key is not null;

create or replace function public.enforce_shared_trip_packing_update()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if old.completed is distinct from new.completed then
    if old.visibility = 'private' then
      if old.created_by <> auth.uid() then
        raise exception 'only the private item owner can mark this item' using errcode = '42501';
      end if;
    elsif old.assigned_to is not null and old.assigned_to <> auth.uid() then
      raise exception 'only the assigned member can mark this item' using errcode = '42501';
    elsif old.assigned_to is null and not public.is_shared_trip_member(old.trip_id) then
      raise exception 'only a trip member can mark this item' using errcode = '42501';
    end if;
  end if;

  if old.assigned_to is distinct from new.assigned_to then
    if old.visibility <> 'shared' then
      if not public.is_shared_trip_owner(old.trip_id) then
        raise exception 'only the trip owner can assign this private item' using errcode = '42501';
      end if;
    elsif not public.is_shared_trip_member(old.trip_id) then
      raise exception 'only an active trip member can assign this item' using errcode = '42501';
    end if;

    if new.assigned_to is not null
       and not exists (
         select 1 from public.shared_trip_members member
         where member.trip_id = new.trip_id
           and member.user_id = new.assigned_to
           and member.status = 'active'
       ) then
      raise exception 'packing assignment target is not an active trip member' using errcode = '42501';
    end if;

    if old.completed is distinct from new.completed then
      raise exception 'assignment and completion must be separate operations' using errcode = '42501';
    end if;

    -- Increment a server-side version so a rapid, legitimate reassignment
    -- gets a distinct idempotency key even within one clock tick.
    new.updated_at := clock_timestamp();
    new.assignment_version := old.assignment_version + 1;
  end if;

  return new;
end;
$$;

create or replace function public.enqueue_packing_assignment_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare key text;
begin
  if new.visibility = 'shared'
     and new.deleted_at is null
     and new.assigned_to is not null
     and exists (
       select 1 from public.shared_trip_members member
       where member.trip_id = new.trip_id
         and member.user_id = new.assigned_to
         and member.status = 'active'
     )
     and new.assigned_to <> new.created_by
  then
    if tg_op = 'UPDATE' and old.assigned_to is not distinct from new.assigned_to then
      return new;
    end if;
    key := format('packing:%s:%s:%s', new.id, new.assigned_to, new.assignment_version);
    begin
      insert into public.notification_events(
        kind, actor_id, trip_id, recipient_id, item_title,
        packing_item_id, assignment_updated_at, dedupe_key
      )
      values (
        'packing_assigned', new.created_by, new.trip_id, new.assigned_to, new.title,
        new.id, new.updated_at, key
      );
    exception when unique_violation then
      null;
    end;
  end if;
  return new;
end;
$$;
