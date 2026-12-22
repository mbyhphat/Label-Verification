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
  if p_status is null or p_status = 'pending' then raise exception 'invalid_review_status'; end if;
  select project_id into project from public.datasets where id = target.dataset_id;
  spans := private.normalize_annotations(project, p_text, p_annotations, target.annotations);
  -- Completing an unchanged review only ends the editing session.
  if target.review_status = p_status and target.text = p_text and target.annotations = spans then
    update public.samples set locked_by = null, locked_until = null, lock_token = null
      where id = p_sample_id returning * into target;
  else
    update public.samples set text = p_text, annotations = spans, review_status = p_status,
      updated_by = auth.uid(), updated_at = now(), version = version + 1,
      completed_at = case when p_status = 'completed' then now() end,
      completed_by = case when p_status = 'completed' then auth.uid() end,
      locked_by = null, locked_until = null, lock_token = null
      where id = p_sample_id returning * into target;
  end if;
  return to_jsonb(target) - array['original_text','original_annotations','lock_token','deleted_at'];
end;
$$;
