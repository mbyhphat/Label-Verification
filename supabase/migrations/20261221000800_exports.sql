-- Freeze membership and data in the same statement. Only approved exports
-- consume the new_approved checkpoint. "remaining" is the unapproved set.
create function public.create_export_batch(p_dataset_id uuid, p_selection public.export_selection)
returns public.export_batches language plpgsql security definer set search_path = pg_catalog
as $$
declare
  batch public.export_batches;
  n integer;
begin
  if not private.dataset_access(p_dataset_id, 'admin') then raise exception 'not_allowed'; end if;
  perform 1 from public.datasets where id = p_dataset_id for update;
  insert into public.export_batches(dataset_id, selection, created_by)
    values (p_dataset_id, p_selection, auth.uid()) returning * into batch;

  with chosen as materialized (
    select s.id, s.sample_index, s.version, s.text, s.language, s.annotations
    from public.samples s
    where s.dataset_id = p_dataset_id and s.deleted_at is null and
      case p_selection
        when 'all' then true
        when 'completed' then s.review_status = 'completed'
        when 'approved' then s.approved_at is not null
        when 'remaining' then s.approved_at is null
        when 'new_approved' then s.approved_at is not null and not exists (
          select from public.export_batch_items i join public.export_batches b on b.id = i.batch_id
          where i.sample_id = s.id and i.version = s.version and b.selection in ('approved','new_approved')
        )
      end
  ), snapshots as (
    insert into private.export_snapshots(sample_id, version, payload)
      select c.id, c.version, private.training_row(c.text, c.language, c.annotations)
      from chosen c where not exists (
        select from private.export_snapshots e where e.sample_id = c.id and e.version = c.version
      )
  )
  insert into public.export_batch_items(batch_id, sample_index, sample_id, version)
    select batch.id, sample_index, id, version from chosen;
  get diagnostics n = row_count;
  if n = 0 then
    delete from public.export_batches where id = batch.id;
    return null;
  end if;
  update public.export_batches set sample_count = n where id = batch.id returning * into batch;
  return batch;
end;
$$;
revoke all on function public.create_export_batch(uuid, public.export_selection) from public, anon, authenticated;
grant execute on function public.create_export_batch(uuid, public.export_selection) to authenticated;

-- Advance by the last index received until sample_count rows have been read.
create function public.read_export_page(p_batch_id uuid, p_after integer default -1, p_limit integer default 250)
returns table (sample_index integer, payload jsonb)
language sql stable security definer set search_path = pg_catalog
as $$
  select i.sample_index, e.payload
  from public.export_batch_items i join private.export_snapshots e using(sample_id, version)
  where i.batch_id = p_batch_id and i.sample_index > p_after
    and exists (select from public.export_batches b where b.id = p_batch_id
      and private.dataset_access(b.dataset_id, 'admin'))
  order by i.sample_index limit greatest(1, least(p_limit, 500));
$$;
revoke all on function public.read_export_page(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.read_export_page(uuid, integer, integer) to authenticated;
