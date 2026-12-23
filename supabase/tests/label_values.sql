begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  outsider_id uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  other public.import_runs;
  item record;
  rows jsonb := '[
    {"source_text":"Ada Ada Ada","language":"en","privacy_mask":[
      {"label":"NAME","value":"Ada","start":0,"end":3},
      {"label":"NAME","value":"Ada","start":4,"end":7},
      {"label":"OTHER","value":"Ada","start":8,"end":11}]},
    {"source_text":"Ada ada","language":"en","privacy_mask":[
      {"label":"NAME","value":"Ada","start":0,"end":3},
      {"label":"NAME","value":"ada","start":4,"end":7}]}
  ]';
begin
  insert into auth.users(id) values (owner_id), (viewer_id), (outsider_id);
  project := private.bootstrap_project(owner_id, 'Value tests');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  perform public.set_project_member(project, viewer_id, 'viewer');
  run := public.begin_dataset_import(project, 'first', repeat('a',64), 2);
  perform public.import_sample_batch(run.id, run.file_sha256, 0, rows);
  other := public.begin_dataset_import(project, 'second', repeat('b',64), 1);
  perform public.import_sample_batch(other.id, other.file_sha256, 0, jsonb_build_array(rows -> 0));

  perform set_config('request.jwt.claim.sub', viewer_id::text, true);
  select * into strict item from public.label_values(run.dataset_id, 'NAME', null, 0, 1);
  assert item.value = 'Ada' and item.occurrences = 3 and item.samples = 2 and item.total_values = 2;
  select * into strict item from public.label_values(run.dataset_id, 'NAME', 'AD', 1, 1);
  assert item.value = 'ada' and item.occurrences = 1 and item.samples = 1;
  assert not exists(select from public.label_values(run.dataset_id, 'NAME', '%'));
  assert not exists(select from public.label_values(run.dataset_id, 'UNKNOWN'));
  assert (select count(*) from public.list_value_samples(run.dataset_id, 'NAME', 'Ada')) = 2;
  assert (select sample_index from public.list_value_samples(run.dataset_id, 'NAME', 'ada')) = 1;
  assert (select sample_index from public.list_value_samples(run.dataset_id, 'NAME', 'Ada', -1, false, 1)) = 0;
  assert (select sample_index from public.list_value_samples(run.dataset_id, 'NAME', 'Ada', 0)) = 1;
  assert (select sample_index from public.list_value_samples(run.dataset_id, 'NAME', 'Ada', 1, true)) = 0;
  assert not exists(select from public.list_value_samples(run.dataset_id, 'OTHER', 'Ada', 0));
  assert not exists(select from public.list_value_samples(run.dataset_id, 'NAME', 'Ad'));
  perform set_config('request.jwt.claim.sub', outsider_id::text, true);
  assert not exists(select from public.label_values(run.dataset_id, 'NAME'));
  assert not exists(select from public.list_value_samples(run.dataset_id, 'NAME', 'Ada'));

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.manage_sample(id, version, 'delete') from public.samples
    where dataset_id = run.dataset_id and sample_index = 0;
  assert (select occurrences from public.label_values(run.dataset_id, 'NAME') where value = 'Ada') = 1;
  assert (select sample_index from public.list_value_samples(run.dataset_id, 'NAME', 'Ada')) = 1;
  reset role;
end;
$test$;
rollback;
