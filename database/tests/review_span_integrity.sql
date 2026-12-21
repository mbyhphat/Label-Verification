-- Run on a local test database with the review migrations applied.
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  project uuid := gen_random_uuid();
  dataset uuid := gen_random_uuid();
  sample uuid := gen_random_uuid();
  first_item uuid := gen_random_uuid();
  second_item uuid := gen_random_uuid();
  pending public.review_items;
  bad jsonb;
begin
  insert into auth.users(id) values (actor);
  perform set_config('request.jwt.claim.sub', actor::text, true);
  insert into public.labeling_projects(id, slug, name) values (project, project::text, 'Review test');
  insert into public.project_members(project_id, user_id, role) values (project, actor, 'reviewer');
  insert into public.datasets(id, project_id, source_key, language) values (dataset, project, 'toy', 'vi');
  insert into public.review_samples(
    id, dataset_id, sample_index, sample_key, language, original_source_text, current_source_text,
    current_privacy_mask
  ) values (
    sample, dataset, 0, 'toy#0', 'vi', 'An va An', 'An va An',
    '[{"label":"NAME","value":"An","start":0,"end":2},{"label":"NAME","value":"An","start":6,"end":8}]'
  );
  insert into public.review_items(
    id, dataset_id, sample_row_id, sample_key, entity_type, value, start_offset, end_offset,
    verdict, replacement_value
  ) values
    (first_item, dataset, sample, 'toy#0', 'NAME', 'An', 0, 2, 'UNREALISTIC_VALUE', 'Minh'),
    (second_item, dataset, sample, 'toy#0', 'NAME', 'An', 6, 8, 'UNREALISTIC_VALUE', 'Binh');
  perform public.open_sample(sample, 120);
  -- Roll back this probe so the following decisions use the original fixture.
  begin
    perform public.update_review_sample_mask(sample, 1,
      '[{"label":"NAME","value":"An","start":0,"end":2}]', 'An');
    assert (select bool_and(needs_reanchor) from public.review_items where sample_row_id = sample);
    raise exception 'reset fixture';
  exception when raise_exception then
    if sqlerrm <> 'reset fixture' then raise; end if;
  end;
  perform public.submit_review_decision(first_item, 1, 1, 'accept', null, 'Minh va An',
    '[{"label":"NAME","value":"Minh","start":0,"end":4},{"label":"NAME","value":"An","start":8,"end":10}]');
  select * into strict pending from public.review_items where id = second_item;
  assert pending.start_offset = 8 and pending.end_offset = 10 and pending.version = 2;
  perform public.open_sample(sample, 120);

  begin
    perform public.submit_review_decision(second_item, 2, 2, 'accept', null, 'Minh vBinhAn',
      '[{"label":"NAME","value":"Binh","start":6,"end":11}]');
    raise exception 'Expected mismatched mask to fail';
  exception when raise_exception then
    if sqlerrm <> 'invalid_privacy_mask' then raise; end if;
  end;
  assert (select status = 'pending' from public.review_items where id = second_item);

  perform public.update_review_sample_mask(sample, 2,
    '[{"label":"NAME","value":"An","start":3,"end":5}]', '🌿 An');
  select * into strict pending from public.review_items where id = second_item;
  assert pending.start_offset = 3 and pending.end_offset = 5 and not pending.needs_reanchor;
  foreach bad in array array[
    '[{"label":"NAME","value":"🌿","start":0,"end":1}]'::jsonb,
    '[{"label":"NAME","value":"An","start":3,"end":6}]'::jsonb,
    '[{"label":"NAME","value":"An","start":3,"end":5},{"label":"NAME","value":"n","start":4,"end":5}]'::jsonb
  ] loop
    begin
      perform public.update_review_sample_mask(sample, 3, bad);
      raise exception 'Invalid edit accepted';
    exception when raise_exception then
      if sqlerrm <> 'invalid_privacy_mask' then raise; end if;
    end;
  end loop;
  perform public.update_review_sample_mask(sample, 3, '[]', '🌿');
  assert (select needs_reanchor and status = 'pending' from public.review_items where id = second_item);
end;
$test$;
rollback;
