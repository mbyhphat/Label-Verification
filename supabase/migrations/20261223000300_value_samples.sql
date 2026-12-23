-- Match both fields on one annotation. The cursor still works after a tag is removed.
create function public.list_value_samples(
  p_dataset_id uuid, p_label text, p_value text, p_cursor integer default -1,
  p_backward boolean default false, p_limit integer default 51
)
returns table (
  id uuid, sample_index integer, preview text, language text, tag_count integer,
  review_status public.review_status, version integer, updated_by uuid, completed_by uuid,
  approved_at timestamptz, locked_by uuid, locked_until timestamptz
)
language sql stable security definer set search_path = pg_catalog
as $$
  -- Keep each direction indexable even when PostgreSQL reuses a generic plan.
  with matches as not materialized (
    select s.id, s.sample_index, left(s.text, 160), s.language, jsonb_array_length(s.annotations),
           s.review_status, s.version, s.updated_by, s.completed_by, s.approved_at, s.locked_by, s.locked_until
    from public.samples s
    where s.dataset_id = p_dataset_id and s.deleted_at is null
      and private.dataset_access(p_dataset_id, 'viewer')
      and s.annotations @> jsonb_build_array(jsonb_build_object('label', p_label, 'value', p_value))
  ), page as (
    (select * from matches where not p_backward and sample_index > p_cursor
      order by sample_index limit greatest(1, least(p_limit, 51)))
    union all
    (select * from matches where p_backward and sample_index < p_cursor
      order by sample_index desc limit greatest(1, least(p_limit, 51)))
  )
  select * from page order by case when p_backward then -sample_index else sample_index end;
$$;
revoke all on function public.list_value_samples(uuid, text, text, integer, boolean, integer) from public, anon, authenticated;
grant execute on function public.list_value_samples(uuid, text, text, integer, boolean, integer) to authenticated;
