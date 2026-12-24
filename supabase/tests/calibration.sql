begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  rid uuid;
  members uuid[] := array[owner_id,reviewer,other_id];
  original jsonb := '[{"start":0,"end":2,"value":"An","label":"NAME"}]';
  saved jsonb;
  before_samples jsonb;
  before_events bigint;
begin
  insert into auth.users(id) values(owner_id),(reviewer),(other_id);
  project := private.bootstrap_project(owner_id,'Calibration');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  perform set_project_member(project,reviewer,'reviewer');
  perform set_project_member(project,other_id,'viewer');
  run := begin_dataset_import(project,'training',repeat('c',64),2);
  perform import_sample_batch(run.id,run.file_sha256,0,'[
    {"source_text":"An","language":"vi","privacy_mask":[{"start":0,"end":2,"value":"An","label":"NAME"}]},
    {"source_text":"None","language":"en","privacy_mask":[]}
  ]');
  select jsonb_agg(jsonb_build_array(text,annotations,version,review_status,locked_by) order by sample_index)
    into before_samples from samples;
  select count(*) into before_events from audit_events;
  begin
    perform configure_calibration(run.dataset_id,'Test','',1,'{}','{}',members,true);
    raise exception 'viewer was enrolled';
  exception when raise_exception then assert sqlerrm like 'Choose at least%'; end;
  perform set_project_member(project,other_id,'reviewer');
  rid := configure_calibration(run.dataset_id,'Test','',1,'{}','{0}',members,false);
  assert calibration_items(rid)='[]'::jsonb;
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert calibration_rounds(project)='[]'::jsonb;
  begin
    perform configure_calibration(run.dataset_id,'Test','',1,'{}','{}',members,true,rid);
    raise exception 'reviewer started round';
  exception when raise_exception then assert sqlerrm='not_allowed'; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform configure_calibration(run.dataset_id,'Test','',2,'{NAME}','{}',members,true,rid);
    raise exception 'partial subset';
  exception when raise_exception then assert sqlerrm like 'Only 1%'; end;
  perform configure_calibration(run.dataset_id,'Test','',1,'{NAME}','{}',members,true,rid);
  assert calibration_items(rid)->0->>'text'='An';
  begin
    perform advance_calibration(rid,'submit');
    raise exception 'unconfirmed submission';
  exception when raise_exception then assert sqlerrm like 'Confirm every%'; end;
  perform save_calibration(rid,0,original,0);
  assert calibration_items(rid)->0->'answers'->(owner_id::text)->'annotations'
    = calibration_items(rid)->0->'original';
  perform advance_calibration(rid,'submit');
  begin
    perform save_calibration(rid,0,'[]',1);
    raise exception 'changed submitted answer';
  exception when raise_exception then assert sqlerrm='not_allowed'; end;
  begin
    perform advance_calibration(rid,'discuss');
    raise exception 'opened with one submission';
  exception when raise_exception then assert sqlerrm like 'At least two%'; end;
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert calibration_items(rid)->0->'answers'='{}'::jsonb;
  begin
    perform save_calibration(rid,0,'[{"start":0,"end":1,"value":"Z","label":"NAME"}]',0);
    raise exception 'invalid range';
  exception when raise_exception then assert sqlerrm='annotation_text_mismatch'; end;
  perform save_calibration(rid,0,original,0);
  perform save_calibration(rid,0,'[]',1);
  begin
    perform save_calibration(rid,0,original,1);
    raise exception 'stale edit';
  exception when raise_exception then assert sqlerrm='stale_version'; end;
  perform advance_calibration(rid,'submit');
  perform set_config('request.jwt.claim.sub',other_id::text,true);
  perform save_calibration(rid,0,original,0);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  assert not (calibration_items(rid)->0->'answers' ? reviewer::text);
  perform advance_calibration(rid,'discuss');
  saved := calibration_items(rid)->0->'answers';
  assert saved ? reviewer::text and saved ? owner_id::text and not saved ? other_id::text;
  begin
    perform advance_calibration(rid,'close');
    raise exception 'unresolved round closed';
  exception when raise_exception then assert sqlerrm like 'Resolve all%'; end;
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  begin
    perform save_calibration(rid,0,original,0,true,'decision');
    raise exception 'reviewer decided';
  exception when raise_exception then assert sqlerrm='not_allowed'; end;
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform save_calibration(rid,0,original,0,true,'decision');
  perform advance_calibration(rid,'close');
  assert calibration_items(rid)->0->'answers'=saved;
  assert calibration_items(rid)->0->>'note'='decision';
  assert calibration_rounds(project)->0->>'phase'='closed';
  assert (select jsonb_agg(jsonb_build_array(text,annotations,version,review_status,locked_by) order by sample_index)
    from samples)=before_samples;
  assert (select count(*) from audit_events)=before_events;
  saved := open_sample(run.dataset_id);
  perform save_sample((saved->>'id')::uuid,(saved->>'lock_token')::uuid,1,'Edited source','[]');
  assert calibration_items(rid)->0->>'text'='An';
  assert jsonb_array_length(calibration_items(rid)->0->'original')=1;
  rid := configure_calibration(run.dataset_id,'Manual','',1,'{}','{0}',members,true);
  assert calibration_items(rid)->0->>'text'='An';
  assert jsonb_array_length(calibration_items(rid)->0->'original')=1;

  rid := configure_calibration(run.dataset_id,'Blind','',1,'{NAME}','{}',members,false,p_blind=>true);
  assert (select value->>'blind'='true' from jsonb_array_elements(calibration_rounds(project)) where value->>'id'=rid::text);
  perform configure_calibration(run.dataset_id,'Blind','',1,'{NAME}','{}',members,true,rid);
  assert (select value->'labels'='[]'::jsonb from jsonb_array_elements(calibration_rounds(project)) where value->>'id'=rid::text);
  assert calibration_items(rid)->0->'original'='[]'::jsonb;
  saved := save_calibration(rid,0,original,0);
  assert saved->0->>'origin'='manual' and saved->0->>'tagged_by'=owner_id::text;
  assert calibration_items(rid)->0->'answers'->(owner_id::text)->'annotations'=saved;
  perform advance_calibration(rid,'submit');
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert calibration_items(rid)->0->'original'='[]'::jsonb;
  assert calibration_items(rid)->0->'answers'='{}'::jsonb;
  perform save_calibration(rid,0,'[]',0);
  perform advance_calibration(rid,'submit');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  assert calibration_items(rid)->0->'original'='[]'::jsonb;
  perform advance_calibration(rid,'discuss');
  assert calibration_items(rid)->0->'original'->0->>'origin'='import';
  assert calibration_items(rid)->0->'answers'->(owner_id::text)->'annotations'=saved;
  assert calibration_items(rid)->0->'answers'->(reviewer::text)->'annotations'='[]'::jsonb;
  perform set_project_member(project,reviewer,null);
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert calibration_items(rid)='[]'::jsonb;
  assert calibration_rounds(project)='[]'::jsonb;
  reset role;
end $test$;
rollback;
