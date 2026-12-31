-- Feedback is written through the authenticated Edge Function, not directly
-- from clients. The migration is additive so it is safe after the original
-- feedback table has already been applied.
alter table public.feedback
  add column if not exists submission_id uuid,
  add column if not exists emailed_at timestamptz;

create unique index if not exists feedback_submission_id_key
  on public.feedback (submission_id)
  where submission_id is not null;

revoke insert on table public.feedback from anon, authenticated;
revoke all on table public.feedback from anon;
grant select on table public.feedback to authenticated;

drop policy if exists "Users can insert their own feedback" on public.feedback;

create or replace function public.submit_feedback(
  p_user_id uuid,
  p_submission_id uuid,
  p_type text,
  p_title text,
  p_description text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  existing public.feedback%rowtype;
  inserted public.feedback%rowtype;
  submission_type text := btrim(coalesce(p_type, ''));
  submission_title text := btrim(coalesce(p_title, ''));
  submission_description text := btrim(coalesce(p_description, ''));
begin
  if p_user_id is null or p_submission_id is null then
    raise exception using errcode = '22023', message = 'Feedback identity is required';
  end if;
  if submission_type not in ('problem', 'feature') then
    raise exception using errcode = '22023', message = 'Feedback type is invalid';
  end if;
  if submission_title = '' or submission_description = '' then
    raise exception using errcode = '22023', message = 'Feedback title and description are required';
  end if;
  if length(submission_title) > 120 or length(submission_description) > 2000 then
    raise exception using errcode = '22023', message = 'Feedback is too long';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_user_id::text, 0)
  );

  select * into existing
  from public.feedback
  where submission_id = p_submission_id
  limit 1;

  if found then
    if existing.user_id <> p_user_id
       or existing.type <> submission_type
       or existing.title <> submission_title
       or existing.description <> submission_description then
      return jsonb_build_object('status', 'conflict', 'saved', false);
    end if;
    return jsonb_build_object(
      'status', 'duplicate',
      'saved', true,
      'feedback_id', existing.id,
      'emailed', existing.emailed_at is not null,
      'emailed_at', existing.emailed_at
    );
  end if;

  if (select count(*) from public.feedback
      where user_id = p_user_id
        and created_at >= pg_catalog.now() - pg_catalog.interval '1 hour') >= 3 then
    return jsonb_build_object('status', 'rate_limited', 'saved', false);
  end if;

  begin
    insert into public.feedback (user_id, submission_id, type, title, description)
    values (p_user_id, p_submission_id, submission_type, submission_title, submission_description)
    returning * into inserted;
  exception when unique_violation then
    select * into existing from public.feedback where submission_id = p_submission_id limit 1;
    if found and existing.user_id = p_user_id
       and existing.type = submission_type
       and existing.title = submission_title
       and existing.description = submission_description then
      return jsonb_build_object(
        'status', 'duplicate', 'saved', true, 'feedback_id', existing.id,
        'emailed', existing.emailed_at is not null, 'emailed_at', existing.emailed_at
      );
    end if;
    return jsonb_build_object('status', 'conflict', 'saved', false);
  end;

  return jsonb_build_object(
    'status', 'saved',
    'saved', true,
    'feedback_id', inserted.id,
    'emailed', false,
    'emailed_at', null
  );
end;
$$;

revoke all on function public.submit_feedback(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_feedback(uuid, uuid, text, text, text) to service_role;
