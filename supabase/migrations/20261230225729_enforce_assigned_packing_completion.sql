-- Keep ordinary shared-item edits available to active members while making
-- completion and assignment changes server-enforced.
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
    if not public.is_shared_trip_owner(old.trip_id) then
      raise exception 'only the trip owner can assign this item' using errcode = '42501';
    end if;
    if new.assigned_to = auth.uid()
       and old.assigned_to is not null
       and old.assigned_to <> auth.uid() then
      raise exception 'the owner cannot take over an item assigned to another member' using errcode = '42501';
    end if;
    if old.completed is distinct from new.completed then
      raise exception 'assignment and completion must be separate operations' using errcode = '42501';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_shared_trip_packing_update on public.shared_trip_packing_items;
create trigger enforce_shared_trip_packing_update
before update on public.shared_trip_packing_items
for each row execute function public.enforce_shared_trip_packing_update();

revoke all on function public.enforce_shared_trip_packing_update() from public, anon, authenticated;

-- The existing notification_events pipeline is extended for canonical packing
-- assignments. The event is queued only after a shared item is assigned to an
-- active member, and the edge function resolves that member's push devices.
alter table public.notification_events drop constraint if exists notification_events_kind_check;
alter table public.notification_events
  add constraint notification_events_kind_check check (kind in ('memory_photos', 'trip_joined', 'packing_assigned'));
alter table public.notification_events
  add column if not exists recipient_id uuid references auth.users(id) on delete cascade,
  add column if not exists item_title text;

create or replace function public.enqueue_packing_assignment_notification()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
    insert into public.notification_events(kind, actor_id, trip_id, recipient_id, item_title)
    values ('packing_assigned', new.created_by, new.trip_id, new.assigned_to, new.title);
  end if;
  return new;
end;
$$;

drop trigger if exists packing_assignment_notification on public.shared_trip_packing_items;
create trigger packing_assignment_notification
after insert or update of assigned_to on public.shared_trip_packing_items
for each row execute function public.enqueue_packing_assignment_notification();

revoke all on function public.enqueue_packing_assignment_notification() from public, anon, authenticated;
