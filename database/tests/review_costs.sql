-- Run against a local database with the review migrations.
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  dataset uuid := gen_random_uuid();
  sample uuid := gen_random_uuid();
  item uuid := gen_random_uuid();
  event public.audit_events;
  bundle jsonb;
begin
  insert into auth.users(id) values (actor);
  perform set_config('request.jwt.claim.sub', actor::text, true);
  insert into public.labeling_projects(id, slug, name) values (project, project::text, 'Costs');
  insert into public.project_members(project_id, user_id, role) values (project, actor, 'reviewer');
  insert into public.datasets(id, project_id, source_key, language) values (dataset, project, 'a', 'vi');
  insert into public.review_samples(id, dataset_id, sample_key, sample_index, language,
    original_source_text, current_source_text, current_privacy_mask, raw_output)
  values (sample, dataset, 'a#0', 0, 'vi', '🌿 An va Bo', '🌿 An va Bo',
    '[{"value":"An","start":3,"end":5,"label":"NAME"},{"value":"Bo","start":9,"end":11,"label":"NAME"}]',
    '{"internal":"never export in a review log"}');
  insert into public.review_items(id, dataset_id, sample_row_id, sample_key, entity_type,
    value, verdict, start_offset, end_offset, raw_audit)
  values (item, dataset, sample, 'a#0', 'NAME', 'An', 'CORRECT', 3, 5, '{"secret":"test"}');

  perform public.open_sample(sample, 120);
  perform public.renew_sample_lock(sample, 1, 120);
  perform public.release_sample_lock(sample);
  perform public.acquire_sample_lock(sample, 1, 120);
  perform public.release_sample_lock(sample);
  assert not exists(select 1 from public.audit_events where dataset_id = dataset), 'Lock events still written';

  set local role authenticated;
  bundle := public.review_sample_detail(sample, false);
  assert bundle #>> '{items,0,id}' = item::text;
  assert bundle #>> '{sample,locked_by}' is null;
  assert not (bundle -> 'sample' ? 'raw_output');
  assert public.dataset_entity_types(dataset) = array['NAME'];
  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  assert public.dataset_entity_types(dataset) = array[]::text[];
  begin
    perform public.review_sample_detail(sample, false);
    raise exception 'non-member can read sample';
  exception when raise_exception then
    if sqlerrm <> 'sample_not_found' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', actor::text, true);

  bundle := public.review_sample_detail(sample, true);
  assert bundle #>> '{sample,current_source_text}' = '🌿 An va Bo';
  assert not (bundle -> 'sample' ?| array['original_source_text','original_privacy_mask','raw_output']);
  assert not (bundle #> '{items,0}' ?| array['raw_audit','raw_export_span']);
  assert public.dataset_entity_types(dataset) = array['NAME'];

  perform public.submit_review_decision(item, 1, 1, 'accept', 'checked');
  select * into strict event from public.audit_events where dataset_id = dataset;
  assert event.actor_id = actor and event.review_item_id = item;
  assert event.after_state ->> 'decision' = 'accept' and event.after_state ->> 'reviewer_note' = 'checked';
  assert not (event.after_state ?| array['added','text','sample','item']);
  assert not (event.before_state ?| array['removed','text','sample','item']);

  perform public.open_sample(sample, 120);
  perform public.update_review_sample_mask(sample, 2,
    '[{"value":"My","start":3,"end":5,"label":"PERSON"},{"value":"Bo","start":9,"end":11,"label":"NAME"}]',
    '🌿 My va Bo');
  select * into strict event from public.audit_events where dataset_id = dataset and action = 'sample_text_mask_updated';
  assert event.before_state ->> 'text' = 'An' and event.after_state ->> 'text' = 'My';
  assert event.after_state ->> 'start' = '3';
  assert jsonb_array_length(event.before_state -> 'removed') = 1;
  assert jsonb_array_length(event.after_state -> 'added') = 1;
  assert event.after_state #>> '{added,0,label}' = 'PERSON';
  assert event.before_state::text not like '%raw_output%';
  perform public.update_review_sample_mask(sample, 3, '[]', null, item, 2);
  select * into strict event from public.audit_events where dataset_id = dataset order by id desc limit 1;
  assert jsonb_array_length(event.before_state -> 'removed') = 2;
  assert not (event.after_state ?| array['text','added']);
  assert (select count(*) from public.audit_events where dataset_id = dataset) = 3;
end;
$test$;
rollback;
