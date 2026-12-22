-- Replace the enum in one pass. The type conversion does not fire the
-- review trigger or touch versions, attribution, locks or historical exports.
drop function public.list_samples(uuid, public.review_status, text, text, uuid, integer, integer);
drop function public.save_sample(uuid, uuid, integer, text, jsonb, public.review_status);

alter type public.review_status rename to review_status_old;
create type public.review_status as enum ('pending', 'completed');

alter table public.samples
  drop constraint samples_check,
  drop constraint samples_check3,
  alter column review_status drop default;
alter table public.samples alter column review_status type public.review_status
  using (case when review_status = 'draft' then 'pending' else review_status::text end)::public.review_status;
alter table public.samples
  alter column review_status set default 'pending',
  add constraint samples_completion_status check ((review_status = 'completed') = (completed_at is not null)),
  add constraint samples_approval_status check (approved_at is null or (review_status = 'completed' and locked_by is null));
drop type public.review_status_old;

create function public.list_samples(
  p_dataset_id uuid, p_status public.review_status default null, p_label text default null,
  p_search text default null, p_reviewer uuid default null, p_after integer default -1, p_limit integer default 100
)
returns table (
  id uuid, sample_index integer, preview text, language text, tag_count integer,
  review_status public.review_status, version integer, updated_by uuid, completed_by uuid,
  approved_at timestamptz, locked_by uuid, locked_until timestamptz
)
language sql stable security definer set search_path = pg_catalog
as $$
  select s.id, s.sample_index, left(s.text, 160), s.language, jsonb_array_length(s.annotations),
         s.review_status, s.version, s.updated_by, s.completed_by, s.approved_at, s.locked_by, s.locked_until
  from public.samples s
  where s.dataset_id = p_dataset_id and s.deleted_at is null and s.sample_index > p_after
    and private.dataset_access(p_dataset_id, 'viewer')
    and (p_status is null or s.review_status = p_status)
    and (p_label is null or s.annotations @> jsonb_build_array(jsonb_build_object('label', p_label)))
    and (p_search is null or strpos(lower(s.text), lower(p_search)) > 0)
    and (p_reviewer is null or coalesce(s.completed_by,s.updated_by) = p_reviewer)
  order by s.sample_index limit greatest(1, least(p_limit, 501));
$$;
revoke all on function public.list_samples(uuid, public.review_status, text, text, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.list_samples(uuid, public.review_status, text, text, uuid, integer, integer) to authenticated;

-- Keep the RPC signature for existing clients, accepting only completions.
create or replace function public.save_sample(
  p_sample_id uuid, p_token uuid, p_version integer, p_text text,
  p_annotations jsonb, p_status public.review_status
)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target public.samples;
  project uuid;
  spans jsonb;
begin
  select * into target from public.samples where id = p_sample_id and deleted_at is null for update;
  if not found or not private.dataset_access(target.dataset_id,'reviewer') then raise exception 'not_allowed'; end if;
  if target.approved_at is not null then raise exception 'sample_approved'; end if;
  if target.version is distinct from p_version then raise exception 'stale_version'; end if;
  if target.locked_by is distinct from auth.uid() or target.lock_token is distinct from p_token
     or target.locked_until is null or target.locked_until <= clock_timestamp() then
    raise exception 'lock_required';
  end if;
  if p_status is distinct from 'completed' then raise exception 'invalid_review_status'; end if;
  select project_id into project from public.datasets where id = target.dataset_id;
  spans := private.normalize_annotations(project, p_text, p_annotations, target.annotations);
  -- Completing an unchanged review only ends the editing session.
  if target.review_status = p_status and target.text = p_text and target.annotations = spans then
    update public.samples set locked_by = null, locked_until = null, lock_token = null
      where id = p_sample_id returning * into target;
  else
    update public.samples set text = p_text, annotations = spans, review_status = p_status,
      updated_by = auth.uid(), updated_at = now(), version = version + 1,
      completed_at = now(),
      completed_by = auth.uid(),
      locked_by = null, locked_until = null, lock_token = null
      where id = p_sample_id returning * into target;
  end if;
  return to_jsonb(target) - array['original_text','original_annotations','lock_token','deleted_at'];
end;
$$;
revoke all on function public.save_sample(uuid, uuid, integer, text, jsonb, public.review_status) from public, anon, authenticated;
grant execute on function public.save_sample(uuid, uuid, integer, text, jsonb, public.review_status) to authenticated;

create or replace function private.record_sample_change()
returns trigger language plpgsql set search_path = pg_catalog
as $$
declare
  changes jsonb := jsonb_build_object('version', new.version,
    'from_status', old.review_status, 'to_status', new.review_status);
  event_name text;
  prefix integer;
  suffix integer;
  before_text text;
  after_text text;
begin
  event_name := case
    when new.deleted_at is not null then 'deleted'
    when new.approved_at is not null then 'approved'
    when old.approved_at is not null then 'unlocked'
    else 'completed' end;
  if old.text <> new.text then
    prefix := private.common_prefix(old.text, new.text);
    before_text := substr(old.text, prefix + 1);
    after_text := substr(new.text, prefix + 1);
    suffix := private.common_prefix(reverse(before_text), reverse(after_text));
    changes := changes || jsonb_build_object(
      'start', private.utf16_length(left(old.text, prefix)),
      'removed_text', left(before_text, length(before_text) - suffix),
      'added_text', left(after_text, length(after_text) - suffix));
  end if;
  if old.annotations <> new.annotations then
    changes := changes || jsonb_build_object(
      'removed', (select coalesce(jsonb_agg(a), '[]') from jsonb_array_elements(old.annotations) a
                  where not new.annotations @> jsonb_build_array(a)),
      'added', (select coalesce(jsonb_agg(a), '[]') from jsonb_array_elements(new.annotations) a
                where not old.annotations @> jsonb_build_array(a)));
  end if;
  insert into public.audit_events(dataset_id, sample_id, actor_id, action, changes)
  values (new.dataset_id, new.id, auth.uid(), event_name, changes);
  return new;
end;
$$;

create or replace function public.dataset_statistics(p_dataset_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog
as $$
  with current_samples as materialized (
    select review_status, approved_at, completed_by, annotations
    from public.samples where dataset_id = p_dataset_id and deleted_at is null
  ), labels as (
    select a ->> 'label' as label, count(*) as total
    from current_samples s cross join lateral jsonb_array_elements(s.annotations) a group by 1
  ), reviewers as (
    select completed_by as reviewer_id,
      count(*) as completed,
      count(approved_at) as approved
    from current_samples where completed_by is not null group by 1
  )
  select jsonb_build_object(
    'total', count(*),
    'pending', count(*) filter (where review_status = 'pending'),
    'completed', count(*) filter (where review_status = 'completed'),
    'approved', count(approved_at),
    'labels', coalesce((select jsonb_object_agg(label, total) from labels), '{}'),
    'reviewers', coalesce((select jsonb_agg(r order by r.completed desc, r.reviewer_id) from reviewers r), '[]')
  ) from current_samples
  having private.dataset_access(p_dataset_id, 'viewer');
$$;
