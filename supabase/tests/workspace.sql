-- Run on a disposable, freshly migrated database as the database operator.
begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  project uuid;
  dataset uuid;
  run public.import_runs;
  sha text := repeat('a',64);
  rows_1 jsonb := '[{"language":"en","source_text":"🌿 An An","privacy_mask":[
    {"start":3,"end":5,"label":"NAME","value":"An"},{"start":6,"end":8,"label":"NAME","value":"An"}]}]';
  rows_2 jsonb := '[{"language":"en","source_text":"none","privacy_mask":[]}]';
  sample uuid;
  token uuid;
  second_sample jsonb;
  edited jsonb;
  spans jsonb;
  batch public.export_batches;
  stats jsonb;
begin
  insert into auth.users(id) values (owner_id), (alice), (bob), (outsider);
  assert enum_range(null::review_status)::text = '{pending,completed}';
  project := private.bootstrap_project(owner_id, 'Test');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  perform public.set_project_member(project, alice, 'reviewer');
  perform public.set_project_member(project, bob, 'reviewer');
  perform public.add_project_labels(project, array['PERSON']);
  run := public.begin_dataset_import(project, 'one', sha, 2);
  dataset := run.dataset_id;
  run := public.import_sample_batch(run.id, sha, 0, rows_1);
  assert run.next_index = 1 and run.completed_at is null;
  assert (public.begin_dataset_import(project, 'one', sha, 2)).next_index = 1;
  assert (public.import_sample_batch(run.id, sha, 0, rows_1)).next_index = 1;
  begin
    perform public.import_sample_batch(run.id, sha, 0, rows_2);
    raise exception 'wrong retry accepted';
  exception when raise_exception then assert sqlerrm = 'batch_content_changed'; end;
  begin
    perform public.import_sample_batch(run.id, repeat('b',64), 1, rows_2);
    raise exception 'wrong source accepted';
  exception when raise_exception then assert sqlerrm = 'source_changed'; end;
  perform set_config('request.jwt.claim.sub', alice::text, true);
  assert not exists(select id from public.datasets where id = dataset);
  assert not exists(select id from public.samples where dataset_id = dataset);
  begin
    perform public.import_sample_batch(run.id, sha, 1, rows_2);
    raise exception 'reviewer imported';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  run := public.import_sample_batch(run.id, sha, 1, rows_2);
  assert run.completed_at is not null;
  assert (public.begin_dataset_import(project, 'one', sha, 2)).id = run.id;
  assert (select count(*) from public.project_labels where project_id = project) = 2;
  begin
    perform public.begin_dataset_import(project, 'one', repeat('b',64), 1);
    raise exception 'duplicate name accepted';
  exception when raise_exception then assert sqlerrm = 'dataset_name_taken'; end;
  batch := public.create_export_batch(dataset,'all');
  assert batch.sample_count = 2;
  select sample_id into sample from public.read_export_page(batch.id) where sample_index = 0;
  assert (select id = sample from public.samples where dataset_id = dataset and sample_index = 0);
  assert not has_function_privilege('anon','public.list_id_samples(uuid,uuid[])','EXECUTE');
  assert (select jsonb_agg(payload order by sample_index) from public.read_export_page(batch.id)) = rows_1 || rows_2;

  perform set_config('request.jwt.claim.sub', outsider::text, true);
  assert not exists(select id from public.samples where dataset_id = dataset);
  assert not exists(select id from public.audit_events where dataset_id = dataset);
  assert not exists(select from public.list_id_samples(dataset, array[sample]));
  assert not exists(select from public.read_export_page(batch.id));
  assert public.dataset_statistics(dataset) is null;
  begin
    perform public.open_sample(dataset);
    raise exception 'outsider acquired lock';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;

  perform set_config('request.jwt.claim.sub', alice::text, true);
  assert (select count(*) from public.list_samples(dataset)) = 2;
  assert (select count(*) from public.list_id_samples(dataset, array[sample, sample, gen_random_uuid()])) = 1;
  assert not exists(select from public.list_id_samples(gen_random_uuid(), array[sample]));
  assert not exists(select from public.list_id_samples(dataset, '{}'::uuid[]));
  assert (select count(*) from public.list_samples(dataset, 'pending', 'NAME')) = 1;
  assert not exists(select from public.read_export_page(batch.id));
  assert not has_column_privilege('authenticated', 'public.samples', 'lock_token', 'SELECT');
  assert not has_table_privilege('authenticated','public.samples','UPDATE');
  assert not has_function_privilege('anon','public.open_sample(uuid,uuid)','EXECUTE');
  edited := public.open_sample(dataset);
  sample := (edited ->> 'id')::uuid;
  token := (edited ->> 'lock_token')::uuid;
  spans := edited -> 'annotations';
  assert spans #>> '{0,origin}' = 'import';
  perform public.renew_sample_lock(sample, token);
  perform set_config('request.jwt.claim.sub', bob::text, true);
  begin
    perform public.open_sample(dataset, sample);
    raise exception 'double lock';
  exception when raise_exception then assert sqlerrm = 'sample_unavailable'; end;
  second_sample := public.open_sample(dataset);
  assert second_sample ->> 'sample_index' = '1';
  assert public.open_sample(dataset) is null;
  perform public.release_sample_lock((second_sample ->> 'id')::uuid,(second_sample ->> 'lock_token')::uuid);
  perform public.release_sample_lock(sample, token);
  assert (select count(*) from public.audit_events where dataset_id = dataset) = 1;
  perform set_config('request.jwt.claim.sub', alice::text, true);
  begin
    perform public.save_sample(sample, token, 2, '🌿 An An', spans);
    raise exception 'stale write';
  exception when raise_exception then assert sqlerrm = 'stale_version'; end;
  edited := public.save_sample(sample, token, 1, '🌿 An An', spans);
  assert edited ->> 'completed_by' = alice::text;
  assert edited ->> 'approved_at' is null;
  begin
    perform public.manage_sample(sample, 2, 'approve');
    raise exception 'reviewer approved';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert (public.create_export_batch(dataset,'completed')).sample_count = 1;
  perform set_config('request.jwt.claim.sub', bob::text, true);
  token := (public.open_sample(dataset, sample) ->> 'lock_token')::uuid;
  -- A second reviewer submitting unchanged tags without their server metadata
  -- must release the lock without taking credit or writing another event.
  assert public.save_sample(sample, token, 2, '🌿 An An',
    (select jsonb_agg(value - array['origin','tagged_by','tagged_at'] order by ord)
     from jsonb_array_elements(spans) with ordinality as tags(value, ord))) = edited;
  assert (select count(*) from public.audit_events where sample_id = sample) = 1;
  begin
    perform public.save_sample(sample, token, 2, '🌿 An An', spans);
    raise exception 'released token reused';
  exception when raise_exception then assert sqlerrm = 'lock_required'; end;
  token := (public.open_sample(dataset, sample) ->> 'lock_token')::uuid;
  spans := jsonb_set(spans, '{1,label}', '"PERSON"');
  edited := public.save_sample(sample, token, 2, '🌿 An An', spans);
  assert edited ->> 'completed_by' = bob::text;
  assert edited #>> '{annotations,0,origin}' = 'import';
  assert edited #>> '{annotations,1,tagged_by}' = bob::text;
  assert public.dataset_statistics(dataset) ->> 'completed' = '1';

  perform set_config('request.jwt.claim.sub', alice::text, true);
  token := (public.open_sample(dataset, sample) ->> 'lock_token')::uuid;
  spans := edited -> 'annotations';
  spans := jsonb_set(jsonb_set(spans,'{0,start}','4'),'{0,end}','6');
  spans := jsonb_set(jsonb_set(spans,'{1,start}','7'),'{1,end}','9');
  edited := public.save_sample(sample, token, 3, '!🌿 An An', spans);
  assert edited #>> '{annotations,1,tagged_by}' = bob::text;
  assert (select changes ->> 'added_text' from public.audit_events where sample_id = sample order by id desc limit 1) = '!';
  assert (select count(*) from public.audit_events where sample_id = sample) = 3;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert (select payload from public.read_export_page(batch.id,-1,1)) = rows_1 -> 0;
  assert (select sample_id = sample and version = 1 from public.read_export_page(batch.id,-1,1));
  assert (select version = 4 from public.list_id_samples(dataset, array[sample]));
  perform public.manage_sample(sample, 4, 'approve');
  stats := public.dataset_statistics(dataset);
  assert stats ->> 'completed' = '1' and stats ->> 'approved' = '1' and stats ->> 'pending' = '1';
  batch := public.create_export_batch(dataset, 'new_approved');
  assert batch.sample_count = 1;
  assert (select payload #>> '{privacy_mask,1,label}' from public.read_export_page(batch.id)) = 'PERSON';
  assert (public.create_export_batch(dataset, 'new_approved')).id is null;
  assert (public.create_export_batch(dataset, 'remaining')).sample_count = 1;
  perform set_config('request.jwt.claim.sub', bob::text, true);
  begin
    perform public.open_sample(dataset, sample);
    raise exception 'approved sample editable';
  exception when raise_exception then assert sqlerrm = 'sample_unavailable'; end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.manage_sample(sample, 5, 'unlock');
  perform public.manage_sample(sample, 6, 'delete');
  assert (select count(*) from public.list_samples(dataset)) = 1;
  assert (select count(*) from public.read_export_page(batch.id)) = 1;
  assert (select sample_id = sample and version = 5 from public.read_export_page(batch.id));
  assert not exists(select from public.list_id_samples(dataset, array[sample]));
  assert (public.import_sample_batch(run.id, sha, 0, rows_1)).next_index = 2;
  reset role;
end;
$test$;
rollback;
