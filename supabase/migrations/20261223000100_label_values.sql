create function public.label_values(
  p_dataset_id uuid, p_label text, p_search text default null,
  p_offset integer default 0, p_limit integer default 50
)
returns table (value text, occurrences bigint, samples bigint, total_values bigint)
language sql stable security definer set search_path = pg_catalog
as $$
  select a ->> 'value', count(*), count(distinct s.id), count(*) over ()
  from public.samples s cross join lateral jsonb_array_elements(s.annotations) a
  where s.dataset_id = p_dataset_id and s.deleted_at is null
    and private.dataset_access(p_dataset_id, 'viewer')
    and s.annotations @> jsonb_build_array(jsonb_build_object('label', p_label))
    and a ->> 'label' = p_label
    and (p_search is null or strpos(lower(a ->> 'value'), lower(p_search)) > 0)
  group by 1
  order by 2 desc, 1
  limit greatest(1, least(p_limit, 100)) offset greatest(0, p_offset);
$$;
revoke all on function public.label_values(uuid, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.label_values(uuid, text, text, integer, integer) to authenticated;
