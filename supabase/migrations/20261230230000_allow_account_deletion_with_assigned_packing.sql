-- Not applied remotely yet. Apply together with the packing assignment migrations.
-- Without it, an account with an assigned packing item cannot be deleted.
create or replace function public.enforce_shared_trip_packing_update()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  -- Deleting an account clears assigned_to through the foreign key. No signed-in
  -- user is behind that update, and it must not block the deletion.
  if auth.uid() is null and new.assigned_to is null
     and old.completed is not distinct from new.completed then
    return new;
  end if;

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

