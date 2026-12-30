-- Safe member projection for shared-trip UI. This deliberately exposes only
-- the fields needed to identify an active trip member.
create or replace function public.list_shared_trip_members(p_trip_id text)
returns table(user_id uuid, display_name text, avatar_url text, role text)
language sql
stable
security definer
set search_path = public
as $$
  select m.user_id,
         coalesce(nullif(trim(p.display_name), ''), 'Traveler')::text,
         case when p.avatar_url like '%/storage/v1/object/public/profile-avatars/%' then p.avatar_url else null end,
         m.role::text
    from public.shared_trip_members m
    left join public.profiles p on p.id = m.user_id
   where m.trip_id = p_trip_id
     and m.status = 'active'
     and public.is_shared_trip_member(p_trip_id)
   order by case when m.role = 'owner' then 0 else 1 end,
            lower(coalesce(nullif(trim(p.display_name), ''), 'Traveler')),
            m.user_id;
$$;

revoke all on function public.list_shared_trip_members(text) from public;
grant execute on function public.list_shared_trip_members(text) to authenticated;

drop policy if exists shared_trip_packing_private_insert on public.shared_trip_packing_items;
create policy shared_trip_packing_private_insert
  on public.shared_trip_packing_items for insert to authenticated
  with check (
    public.is_shared_trip_member(trip_id)
    and created_by = auth.uid()
    and (
      (visibility = 'private' and assigned_to is null)
      or (visibility = 'shared' and (
        assigned_to is null
        or exists (
          select 1 from public.shared_trip_members m
           where m.trip_id = shared_trip_packing_items.trip_id
             and m.user_id = shared_trip_packing_items.assigned_to
             and m.status = 'active'
        )
      ))
    )
  );

drop policy if exists shared_trip_packing_private_update on public.shared_trip_packing_items;
create policy shared_trip_packing_private_update
  on public.shared_trip_packing_items for update to authenticated
  using (
    public.is_shared_trip_member(trip_id)
    and (visibility = 'shared' or created_by = auth.uid())
  )
  with check (
    public.is_shared_trip_member(trip_id)
    and (
      (visibility = 'private' and assigned_to is null and created_by = auth.uid())
      or (visibility = 'shared' and (
        assigned_to is null
        or exists (
          select 1 from public.shared_trip_members m
           where m.trip_id = shared_trip_packing_items.trip_id
             and m.user_id = shared_trip_packing_items.assigned_to
             and m.status = 'active'
        )
      ))
    )
  );
