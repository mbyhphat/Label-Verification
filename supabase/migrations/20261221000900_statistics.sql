-- Count a completed sample once, for its latest completing reviewer.
-- Approved is a subset of completed. A live editing lease changes neither.
create function public.dataset_statistics(p_dataset_id uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog
as $$
  with current_samples as materialized (
    select review_status, approved_at, completed_by, updated_by, annotations
    from public.samples where dataset_id = p_dataset_id and deleted_at is null
  ), labels as (
    select a ->> 'label' as label, count(*) as total
    from current_samples s cross join lateral jsonb_array_elements(s.annotations) a group by 1
  ), reviewers as (
    select coalesce(completed_by, updated_by) as reviewer_id,
      count(*) filter (where review_status = 'completed') as completed,
      count(*) filter (where review_status = 'draft') as drafts,
      count(approved_at) as approved
    from current_samples where updated_by is not null group by 1
  )
  select jsonb_build_object(
    'total', count(*),
    'pending', count(*) filter (where review_status = 'pending'),
    'draft', count(*) filter (where review_status = 'draft'),
    'completed', count(*) filter (where review_status = 'completed'),
    'approved', count(approved_at),
    'labels', coalesce((select jsonb_object_agg(label, total) from labels), '{}'),
    'reviewers', coalesce((select jsonb_agg(r order by r.completed desc, r.reviewer_id) from reviewers r), '[]')
  ) from current_samples
  having private.dataset_access(p_dataset_id, 'viewer');
$$;
revoke all on function public.dataset_statistics(uuid) from public, anon, authenticated;
grant execute on function public.dataset_statistics(uuid) to authenticated;
