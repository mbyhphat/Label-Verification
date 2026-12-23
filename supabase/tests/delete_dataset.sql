begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  reviewer_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  denied uuid;
  project uuid;
  run public.import_runs;
  other public.import_runs;
  sample uuid;
  batch public.export_batches;
  rid uuid;
  rows jsonb := '[{"source_text":"An","language":"vi","privacy_mask":[
    {"label":"NAME","value":"An","start":0,"end":2}]}]';
begin
  insert into auth.users(id) values (owner_id),(admin_id),(reviewer_id),(viewer_id),(outsider_id);
  project := private.bootstrap_project(owner_id, 'Deletion');
  perform private.bootstrap_project(outsider_id, 'Another project');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  perform public.set_project_member(project, admin_id, 'admin');
  perform public.set_project_member(project, reviewer_id, 'reviewer');
  perform public.set_project_member(project, viewer_id, 'viewer');
  run := public.begin_dataset_import(project, 'remove', repeat('a',64), 1);
  perform public.import_sample_batch(run.id, run.file_sha256, 0, rows);
  other := public.begin_dataset_import(project, 'keep', repeat('b',64), 1);
  perform public.import_sample_batch(other.id, other.file_sha256, 0, rows);
  select id into strict sample from public.samples where dataset_id = run.dataset_id;
  rid := public.configure_calibration(run.dataset_id, 'round', '', 1, '{}', '{0}', array[owner_id,reviewer_id], true);
  perform public.save_calibration(rid, 0, '[]', 0);
  batch := public.create_export_batch(run.dataset_id, 'all');
  perform public.create_export_batch(run.dataset_id, 'all');
  perform public.create_export_batch(other.dataset_id, 'all');
  perform public.manage_sample(sample, 1, 'delete');

  foreach denied in array array[viewer_id, reviewer_id, outsider_id] loop
    perform set_config('request.jwt.claim.sub', denied::text, true);
    begin
      perform public.delete_dataset(run.dataset_id);
      raise exception 'unauthorized deletion';
    exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  end loop;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform public.delete_dataset(run.dataset_id);
  -- Inspect physical rows without RLS filtering out deleted or inaccessible data.
  reset role;
  assert not exists(select from public.datasets where id = run.dataset_id);
  assert not exists(select from public.import_runs where dataset_id = run.dataset_id);
  assert not exists(select from public.samples where dataset_id = run.dataset_id);
  assert not exists(select from public.audit_events where dataset_id = run.dataset_id);
  assert not exists(select from public.export_batches where dataset_id = run.dataset_id);
  assert not exists(select from public.export_batch_items where batch_id = batch.id or sample_id = sample);
  assert not exists(select from private.export_snapshots where sample_id = sample);
  assert not exists(select from private.calibration_rounds where dataset_id = run.dataset_id);
  assert not exists(select from private.calibration_items where round_id = rid);
  assert not exists(select from private.calibration_answers where round_id = rid);
  assert exists(select from public.samples where dataset_id = other.dataset_id);
  assert exists(select from public.audit_events where dataset_id = other.dataset_id);
  assert exists(select from public.export_batches where dataset_id = other.dataset_id);
  assert exists(select from public.project_labels where project_id = project and label = 'NAME');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  run := public.begin_dataset_import(project, 'remove', repeat('a',64), 2);
  perform public.import_sample_batch(run.id, run.file_sha256, 0, rows);
  perform public.delete_dataset(run.dataset_id);
  assert not exists(select from public.datasets where id = run.dataset_id);
  perform public.delete_dataset(other.dataset_id);
  assert not exists(select from public.datasets where project_id = project);
  reset role;
end;
$test$;
rollback;
