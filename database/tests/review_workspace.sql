-- Local regression test for queue membership, pagination and lock ownership.
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  colleague uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  dataset uuid := gen_random_uuid();
  sample uuid := gen_random_uuid();
  request jsonb;
  page jsonb;
  other_page jsonb;
begin
  insert into auth.users(id) values (actor), (colleague);
  perform set_config('request.jwt.claim.sub', actor::text, true);
  insert into public.labeling_projects(id, slug, name) values (project, project::text, 'Queue test');
  insert into public.project_members(project_id, user_id, role)
    values (project, actor, 'reviewer'), (project, colleague, 'reviewer');
  insert into public.datasets(id, project_id, source_key, language) values (dataset, project, 'toy', 'vi');
  insert into public.review_samples(
    id, dataset_id, sample_index, sample_key, language, original_source_text, current_source_text
  ) values (sample, dataset, 0, 'toy#0', 'vi', 'An va Bo', 'An va Bo');
  insert into public.review_items(
    dataset_id, sample_row_id, sample_key, entity_type, value, audit_record_id, verdict, status, decision
  ) values
    (dataset, sample, 'toy#0', 'NAME', 'An', 1, 'CORRECT', 'pending', null),
    (dataset, sample, 'toy#0', 'NAME', 'Bo', 2, 'CORRECT', 'pending', null),
    (dataset, sample, 'toy#0', 'NAME', 'Bo', 3, 'CORRECT', 'completed', 'accept'),
    (dataset, sample, 'toy#0', 'NAME', 'An', 4, 'CORRECT', 'skipped', null);
  request := jsonb_build_object('dataset_id', dataset, 'limit', 1, 'search', 'va Bo');
  assert public.count_review_items_filtered(request) ->> 'filtered_total' = '2', 'expected pending only';
  assert public.count_labeled_review_items_filtered(request) ->> 'filtered_total' = '1';
  page := public.list_review_items_page_v2(request);
  assert page #>> '{items,0,audit_record_id}' = '1' and page ->> 'has_more' = 'true';
  other_page := public.list_review_items_page_v2(request || jsonb_build_object('after', page -> 'next_after'));
  assert other_page #>> '{items,0,audit_record_id}' = '2' and other_page ->> 'has_more' = 'false';
  assert public.list_labeled_review_items_page(request) #>> '{items,0,audit_record_id}' = '3';

  perform public.open_sample(sample, 30);
  perform public.renew_sample_lock(sample, 1, 120);
  assert (select locked_until > now() + interval '90 seconds' from public.review_samples where id = sample);
  begin
    perform public.renew_sample_lock(sample, 0, 120);
    raise exception 'Stale version renewed';
  exception when raise_exception then
    if sqlerrm <> 'lock_conflict_or_stale_version' then raise; end if;
  end;
  perform public.release_sample_lock(sample);
  begin
    perform public.renew_sample_lock(sample, 1, 120);
    raise exception 'Released lock reacquired';
  exception when raise_exception then
    if sqlerrm <> 'lock_conflict_or_stale_version' then raise; end if;
  end;
  perform set_config('request.jwt.claim.sub', colleague::text, true);
  perform public.open_sample(sample, 30);
  perform set_config('request.jwt.claim.sub', actor::text, true);
  begin
    perform public.renew_sample_lock(sample, 1, 120);
    raise exception 'Another reviewer lost the lock';
  exception when raise_exception then
    if sqlerrm <> 'lock_conflict_or_stale_version' then raise; end if;
  end;
  perform public.release_sample_lock(sample);
  assert (select locked_by = colleague from public.review_samples where id = sample);
  perform set_config('request.jwt.claim.sub', colleague::text, true);
  update public.review_samples set locked_until = now() - interval '1 second' where id = sample;
  begin
    perform public.renew_sample_lock(sample, 1, 120);
    raise exception 'Expired lock renewed';
  exception when raise_exception then
    if sqlerrm <> 'lock_conflict_or_stale_version' then raise; end if;
  end;

  perform public.open_sample(sample, 30);
  perform public.submit_review_decision((page #>> '{items,0,id}')::uuid, 1, 1, 'accept');
  assert public.count_review_items_filtered(request) ->> 'filtered_total' = '1';
  assert public.count_labeled_review_items_filtered(request) ->> 'filtered_total' = '2';
  assert public.list_review_items_page_v2(request) #>> '{items,0,audit_record_id}' = '2';
  assert (select locked_by is null from public.review_samples where id = sample);
end;
$test$;
rollback;
