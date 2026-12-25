begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  rid uuid;
  sid uuid;
  v integer;
  taken jsonb;
  result jsonb;
  tags jsonb := '[{"start":0,"end":2,"value":"Bo","label":"NAME"}]';
begin
  insert into auth.users(id) values(owner_id),(reviewer);
  project := private.bootstrap_project(owner_id,'Calibration edits');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  perform set_project_member(project,reviewer,'reviewer');
  run := begin_dataset_import(project,'training',repeat('c',64),1);
  perform import_sample_batch(run.id,run.file_sha256,0,'[
    {"source_text":"An","language":"vi","privacy_mask":[{"start":0,"end":2,"value":"An","label":"NAME"}]}
  ]');
  select id,version into sid,v from samples where dataset_id=run.dataset_id;
  rid := configure_calibration(run.dataset_id,'Text','',1,'{}','{0}',array[owner_id,reviewer],true);
  begin
    perform save_calibration(rid,0,tags,0,p_text=>'An');
    raise exception 'wrong value accepted';
  exception when raise_exception then assert sqlerrm='annotation_text_mismatch'; end;
  result := save_calibration(rid,0,tags,0,p_text=>'Bo');
  assert result->0->>'value'='Bo' and result->0->>'origin'='manual';
  perform save_calibration(rid,0,'[]',1,p_text=>'Bo');
  assert calibration_items(rid)->0->'answers'->(owner_id::text)->>'edited_text'='Bo';
  perform advance_calibration(rid,'submit');
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert calibration_items(rid)->0->'answers'='{}'::jsonb;
  perform save_calibration(rid,0,'[]',0);
  perform advance_calibration(rid,'submit');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform advance_calibration(rid,'discuss');
  begin
    perform advance_calibration(rid,'close');
    raise exception 'text-only disagreement ignored';
  exception when raise_exception then assert sqlerrm like 'Resolve all%'; end;
  begin
    perform apply_calibration_decision(rid,0,v);
    raise exception 'missing decision applied';
  exception when raise_exception then assert sqlerrm='invalid_sample_action'; end;
  perform save_calibration(rid,0,tags,0,true,'test','Bo');
  assert calibration_items(rid)->0->>'decision_text'='Bo';
  assert (calibration_items(rid)->0->'current_sample'->>'version')::integer=v;
  assert (select text='An' and version=v from samples where id=sid);
  perform advance_calibration(rid,'close');
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  assert calibration_items(rid)->0->'current_sample'='null'::jsonb;
  begin
    perform apply_calibration_decision(rid,0,v);
    raise exception 'reviewer applied decision';
  exception when raise_exception then assert sqlerrm='not_allowed'; end;
  taken := open_sample(run.dataset_id,sid);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform apply_calibration_decision(rid,0,v);
    raise exception 'edit lock ignored';
  exception when raise_exception then assert sqlerrm='sample_busy'; end;
  perform set_config('request.jwt.claim.sub',reviewer::text,true);
  perform save_sample(sid,(taken->>'lock_token')::uuid,v,'Other','[]');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  begin
    perform apply_calibration_decision(rid,0,v);
    raise exception 'stale preview accepted';
  exception when raise_exception then assert sqlerrm='stale_version'; end;
  v := manage_sample(sid,v+1,'approve');
  begin
    perform apply_calibration_decision(rid,0,v);
    raise exception 'approval ignored';
  exception when raise_exception then assert sqlerrm='sample_approved'; end;
  v := manage_sample(sid,v,'unlock');
  assert apply_calibration_decision(rid,0,v)=v+1;
  assert (select text='Bo' and version=v+1 and annotations->0->>'value'='Bo'
    and completed_by=owner_id and locked_by is null from samples where id=sid);
  assert exists(select from audit_events where sample_id=sid and actor_id=owner_id and action='completed');
  assert calibration_items(rid)->0->>'text'='An';
  assert (calibration_items(rid)->0->>'applied_version')::integer=v+1;
  begin
    perform apply_calibration_decision(rid,0,v+1);
    raise exception 'decision applied twice';
  exception when raise_exception then assert sqlerrm='invalid_sample_action'; end;
end $test$;
rollback;
