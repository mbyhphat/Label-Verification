-- Cursor is the immutable, zero-based sample_index. Fetch one extra row for has_more.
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

-- No id means "Review next". Claim and read happen in one transaction.
create function public.open_sample(p_dataset_id uuid, p_sample_id uuid default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target public.samples;
begin
  if not private.dataset_access(p_dataset_id,'reviewer') then raise exception 'not_allowed'; end if;
  select * into target from public.samples
    where dataset_id = p_dataset_id and deleted_at is null and approved_at is null
      and (locked_until is null or locked_until <= clock_timestamp())
      and case when p_sample_id is null then review_status = 'pending' else id = p_sample_id end
    order by sample_index limit 1 for update skip locked;
  if not found then
    if p_sample_id is null then return null; end if;
    raise exception 'sample_unavailable';
  end if;
  update public.samples set locked_by = auth.uid(), locked_until = clock_timestamp() + interval '120 seconds',
    lock_token = gen_random_uuid() where id = target.id returning * into target;
  return to_jsonb(target) - array['original_text','original_annotations','deleted_at'];
end;
$$;
revoke all on function public.open_sample(uuid, uuid) from public, anon, authenticated;
grant execute on function public.open_sample(uuid, uuid) to authenticated;

create function public.renew_sample_lock(p_sample_id uuid, p_token uuid)
returns timestamptz language plpgsql security definer set search_path = pg_catalog
as $$
declare
  expiry timestamptz;
begin
  update public.samples set locked_until = clock_timestamp() + interval '120 seconds'
    where id = p_sample_id and locked_by = auth.uid() and lock_token = p_token
      and locked_until > clock_timestamp() and private.dataset_access(dataset_id,'reviewer')
    returning locked_until into expiry;
  if not found then raise exception 'lock_required'; end if;
  return expiry;
end;
$$;
revoke all on function public.renew_sample_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.renew_sample_lock(uuid, uuid) to authenticated;

create function public.release_sample_lock(p_sample_id uuid, p_token uuid)
returns void language sql security definer set search_path = pg_catalog
as $$
  update public.samples set locked_by = null, locked_until = null, lock_token = null
    where id = p_sample_id and locked_by = auth.uid() and lock_token = p_token;
$$;
revoke all on function public.release_sample_lock(uuid, uuid) from public, anon, authenticated;
grant execute on function public.release_sample_lock(uuid, uuid) to authenticated;

-- Both Save Draft and Complete end this editing session. Completion requires
-- no admin action and can also be recorded on an unchanged sample.
create function public.save_sample(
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
  if p_status is null or p_status = 'pending' then raise exception 'invalid_review_status'; end if;
  select project_id into project from public.datasets where id = target.dataset_id;
  spans := private.normalize_annotations(project, p_text, p_annotations, target.annotations);
  update public.samples set text = p_text, annotations = spans, review_status = p_status,
    updated_by = auth.uid(), updated_at = now(), version = version + 1,
    completed_at = case when p_status = 'completed' then now() end,
    completed_by = case when p_status = 'completed' then auth.uid() end,
    locked_by = null, locked_until = null, lock_token = null
    where id = p_sample_id returning * into target;
  return to_jsonb(target) - array['original_text','original_annotations','lock_token','deleted_at'];
end;
$$;
revoke all on function public.save_sample(uuid, uuid, integer, text, jsonb, public.review_status) from public, anon, authenticated;
grant execute on function public.save_sample(uuid, uuid, integer, text, jsonb, public.review_status) to authenticated;

-- Admin approval is an optional edit freeze. Deletion is reversible in storage
-- so historical exports and the audit trail keep their references.
create function public.manage_sample(p_sample_id uuid, p_version integer, p_action text)
returns integer language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target public.samples;
begin
  select * into target from public.samples where id = p_sample_id and deleted_at is null for update;
  if not found or not private.dataset_access(target.dataset_id,'admin') then raise exception 'not_allowed'; end if;
  if target.version is distinct from p_version then raise exception 'stale_version'; end if;
  if target.locked_until > clock_timestamp() then raise exception 'sample_busy'; end if;
  if p_action = 'approve' and target.approved_at is null and target.review_status = 'completed' then
    update public.samples set approved_by = auth.uid(), approved_at = now(), version = version + 1,
      locked_by = null, locked_until = null, lock_token = null where id = p_sample_id;
  elsif p_action = 'unlock' and target.approved_at is not null then
    update public.samples set approved_by = null, approved_at = null, version = version + 1 where id = p_sample_id;
  elsif p_action = 'delete' and target.approved_at is null then
    update public.samples set deleted_at = now(), version = version + 1,
      locked_by = null, locked_until = null, lock_token = null where id = p_sample_id;
  else
    raise exception 'invalid_sample_action';
  end if;
  return target.version + 1;
end;
$$;
revoke all on function public.manage_sample(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.manage_sample(uuid, integer, text) to authenticated;
