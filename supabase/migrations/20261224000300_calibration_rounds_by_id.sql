-- Resolve the uploaded IDs in file order and create all three rounds in one transaction.
create function public.create_calibration_rounds_by_id(
  p_dataset uuid, p_name text, p_instructions text, p_sample_ids uuid[], p_members uuid[], p_start boolean
) returns void language plpgsql security invoker set search_path = pg_catalog as $$
declare
  indices integer[];
  matched integer;
begin
  if not private.dataset_access(p_dataset, 'admin') then raise exception 'not_allowed'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 150 then
    raise exception 'Enter a round name of up to 150 characters.';
  end if;
  if cardinality(p_sample_ids) is distinct from 300 then raise exception 'Choose exactly 300 sample IDs.'; end if;

  select array_agg(s.sample_index order by entry.pos), count(distinct s.id)
    into indices, matched
    from unnest(p_sample_ids) with ordinality as entry(id, pos)
    join public.samples s on s.id = entry.id and s.dataset_id = p_dataset;
  if matched <> 300 then raise exception 'Choose 300 distinct, available samples from this dataset.'; end if;

  for i in 1..3 loop
    perform public.configure_calibration(p_dataset, btrim(p_name) || ' · Round ' || i, p_instructions,
      100, '{}', indices[(i-1)*100+1:i*100], p_members, p_start);
  end loop;
end $$;

revoke all on function public.create_calibration_rounds_by_id(uuid,text,text,uuid[],uuid[],boolean)
  from public, anon, authenticated;
grant execute on function public.create_calibration_rounds_by_id(uuid,text,text,uuid[],uuid[],boolean)
  to authenticated;
