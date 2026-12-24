begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  second uuid := gen_random_uuid();
  third uuid := gen_random_uuid();
  team uuid[] := array[owner_id, reviewer];
  project uuid;
  run public.import_runs;
  ids uuid[];
  bad uuid;
  rounds jsonb;
  r jsonb;
  items jsonb;
begin
  insert into auth.users(id) values(owner_id),(reviewer),(second),(third);
  project := private.bootstrap_project(owner_id,'Three rounds');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  perform public.set_project_member(project,reviewer,'reviewer');
  perform public.set_project_member(project,second,'reviewer');
  perform public.set_project_member(project,third,'reviewer');
  run := public.begin_dataset_import(project,'Fold',repeat('a',64),300);
  perform public.import_sample_batch(run.id,run.file_sha256,0,
    (select jsonb_agg(jsonb_build_object('language','en','source_text','Item '||i,'privacy_mask','[]'::jsonb))
      from generate_series(1,300) i));
  select array_agg(id order by sample_index desc) into ids from public.samples where dataset_id=run.dataset_id;

  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  begin
    perform public.create_calibration_rounds_by_id(run.dataset_id,'Bad','',ids,team,true);
    raise exception 'non-admin started rounds';
  exception when raise_exception then assert sqlerrm='not_allowed'; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform public.create_calibration_rounds_by_id(run.dataset_id,'Short','',ids[1:299],team,true);
    raise exception 'accepted short file';
  exception when raise_exception then assert sqlerrm like 'Choose exactly%'; end;
  foreach bad in array array[ids[1],gen_random_uuid()]::uuid[] loop
    begin
      perform public.create_calibration_rounds_by_id(run.dataset_id,'Bad','',ids[1:299]||bad,team,false);
      raise exception 'accepted duplicate or missing sample';
    exception when raise_exception then assert sqlerrm like 'Choose 300 distinct%'; end;
  end loop;
  assert public.calibration_rounds(project)='[]'::jsonb;

  perform public.create_calibration_rounds_by_id(run.dataset_id,'Draft','',ids,team,false);
  rounds := public.calibration_rounds(project);
  assert jsonb_array_length(rounds)=3;
  for i in 1..3 loop
    select value into strict r from jsonb_array_elements(rounds) where value->>'name'='Draft · Round '||i;
    assert r->>'phase'='draft' and r->>'size'='100';
    assert jsonb_array_length(r->'indices')=100 and (r->'indices'->>0)::integer=399-100*i;
  end loop;
  begin
    perform public.create_calibration_rounds_by_id(run.dataset_id,'Incomplete','',ids,team,true,
      array[owner_id,second],array[third],'{true,false,true}');
    raise exception 'accepted a one-person team';
  exception when raise_exception then assert sqlerrm like 'Choose at least two%'; end;
  assert jsonb_array_length(public.calibration_rounds(project))=3;
  perform public.create_calibration_rounds_by_id(run.dataset_id,'Fold','Verify',ids,team,true,
    array[owner_id,second],array[owner_id,third],'{true,false,true}');
  rounds := public.calibration_rounds(project);
  assert jsonb_array_length(rounds)=6;
  for i in 1..3 loop
    select value into strict r from jsonb_array_elements(rounds) where value->>'name'='Fold · Round '||i;
    assert r->>'phase'='active' and r->>'instructions'='Verify';
    assert (r->>'blind')::boolean=(i<>2);
    assert r->'participants'=to_jsonb(array[owner_id,(array[reviewer,second,third])[i]]);
    items := public.calibration_items((r->>'id')::uuid);
    assert jsonb_array_length(items)=100;
    assert (items->0->>'sample_index')::integer=300-100*i and (items->99->>'sample_index')::integer=399-100*i;
  end loop;
  perform set_config('request.jwt.claim.sub',second::text,true);
  rounds := public.calibration_rounds(project);
  assert jsonb_array_length(rounds)=1 and rounds->0->>'name'='Fold · Round 2';
  assert public.calibration_items((r->>'id')::uuid)='[]'::jsonb;
  reset role;
end $test$;
rollback;
