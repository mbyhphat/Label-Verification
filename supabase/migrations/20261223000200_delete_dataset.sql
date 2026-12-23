create function public.delete_dataset(p_dataset_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog
as $$
begin
  -- Match import_sample_batch's lock order when deleting a partial import.
  perform 1 from public.import_runs
    where dataset_id = p_dataset_id and private.has_role(project_id, 'admin')
    for update;
  -- Incomplete imports have no ready_at, so authorize against their project.
  perform 1 from public.datasets
    where id = p_dataset_id and private.has_role(project_id, 'admin')
    for update;
  if not found then raise exception 'not_allowed'; end if;

  delete from public.import_runs where dataset_id = p_dataset_id;

  perform 1 from private.calibration_rounds where dataset_id = p_dataset_id for update;
  delete from private.calibration_answers a using private.calibration_rounds r
    where a.round_id = r.id and r.dataset_id = p_dataset_id;
  delete from private.calibration_items i using private.calibration_rounds r
    where i.round_id = r.id and r.dataset_id = p_dataset_id;
  delete from private.calibration_rounds where dataset_id = p_dataset_id;

  delete from public.export_batch_items i using public.export_batches b
    where i.batch_id = b.id and b.dataset_id = p_dataset_id;
  delete from public.export_batches where dataset_id = p_dataset_id;
  delete from private.export_snapshots e using public.samples s
    where e.sample_id = s.id and s.dataset_id = p_dataset_id;

  delete from public.audit_events where dataset_id = p_dataset_id;
  delete from public.samples where dataset_id = p_dataset_id;
  delete from public.datasets where id = p_dataset_id;
end;
$$;
revoke all on function public.delete_dataset(uuid) from public, anon, authenticated;
grant execute on function public.delete_dataset(uuid) to authenticated;
