begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  item jsonb;
  sample uuid;
  token uuid;
  batch public.export_batches;
  rows jsonb := '[{"source_text":"one","language":"en","privacy_mask":[]},{"source_text":"two","language":"en","privacy_mask":[]}]';
begin
  insert into auth.users(id) values (owner_id), (reviewer);
  project := private.bootstrap_project(owner_id, 'Admin tests');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  perform public.set_project_member(project, reviewer, 'reviewer');
  run := public.begin_dataset_import(project, 'demo', repeat('a',64), 2);
  perform public.import_sample_batch(run.id, run.file_sha256, 0, rows);

  perform set_config('request.jwt.claim.sub', reviewer::text, true);
  assert not exists(select from public.daily_completions(run.dataset_id, 'UTC'));
  item := public.open_sample(run.dataset_id);
  sample := (item ->> 'id')::uuid;
  token := (item ->> 'lock_token')::uuid;
  begin
    perform public.manage_open_sample(sample, token, 1, 'delete');
    raise exception 'reviewer deleted sample';
  exception when raise_exception then assert sqlerrm = 'lock_required'; end;
  begin
    perform public.save_and_reopen_sample(sample, token, 1, 'one', '[]');
    raise exception 'reviewer kept the sample open';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  perform public.save_sample(sample, token, 1, 'one', '[]');

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  assert (select count(*) from public.daily_completions(run.dataset_id,'Asia/Ho_Chi_Minh')) = 14;
  assert (select sum(completed) from public.daily_completions(run.dataset_id,'UTC')) = 1;
  batch := public.create_export_batch(run.dataset_id,'completed');
  assert batch.sample_count = 1;
  item := public.open_sample(run.dataset_id, sample);
  token := (item ->> 'lock_token')::uuid;
  begin
    perform public.manage_open_sample(sample, gen_random_uuid(), 2, 'approve');
    raise exception 'wrong lease accepted';
  exception when raise_exception then assert sqlerrm = 'lock_required'; end;
  begin
    perform public.manage_open_sample(sample, token, 1, 'approve');
    raise exception 'stale version accepted';
  exception when raise_exception then assert sqlerrm = 'stale_version'; end;
  assert public.manage_open_sample(sample, token, 2, 'approve') = 3;
  assert (public.create_export_batch(run.dataset_id,'remaining')).sample_count = 1;
  assert (public.create_export_batch(run.dataset_id,'approved')).sample_count = 1;
  assert public.create_export_batch(run.dataset_id,'new_approved') is null;
  perform public.manage_sample(sample, 3, 'unlock');
  item := public.open_sample(run.dataset_id, sample);
  perform public.manage_open_sample(sample, (item ->> 'lock_token')::uuid, 4, 'delete');
  assert not exists(select from public.samples where id = sample);
  assert (select sum(completed) from public.daily_completions(run.dataset_id,'UTC')) = 0;
  assert (select payload from public.read_export_page(batch.id)) = rows -> 0;
  assert (select count(*) from public.audit_events where sample_id = sample) = 4;
  item := public.open_sample(run.dataset_id);
  sample := (item ->> 'id')::uuid;
  token := (item ->> 'lock_token')::uuid;
  item := public.save_and_reopen_sample(sample, token, 1, 'two edited', '[]');
  assert (item ->> 'id')::uuid = sample and item ->> 'text' = 'two edited';
  assert item ->> 'review_status' = 'completed' and item ->> 'approved_at' is null;
  assert public.manage_open_sample(sample, (item ->> 'lock_token')::uuid, 2, 'approve') = 3;
  reset role;
end;
$test$;
rollback;
