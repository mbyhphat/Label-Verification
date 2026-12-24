begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  member uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  aid uuid;
  second_id uuid;
  extra_id uuid;
  sid uuid;
  denied uuid;
  opened jsonb;
  token uuid;
  tags jsonb;
begin
  insert into auth.users(id) values(owner_id),(admin_id),(member),(viewer),(outsider);
  project := private.bootstrap_project(owner_id,'Team');
  perform private.bootstrap_project(outsider,'Outside');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  perform public.set_project_member(project,admin_id,'admin');
  perform public.set_project_member(project,member,'reviewer');
  perform public.set_project_member(project,viewer,'viewer');
  run := public.begin_dataset_import(project,'Training',repeat('a',64),4);
  perform public.import_sample_batch(run.id,run.file_sha256,0,'[
    {"source_text":"One","language":"en","privacy_mask":[]},
    {"source_text":"An","language":"vi","privacy_mask":[{"label":"NAME","value":"An","start":0,"end":2}]},
    {"source_text":"An","language":"vi","privacy_mask":[{"label":"OTHER","value":"An","start":0,"end":2}]},
    {"source_text":"Four","language":"en","privacy_mask":[]}
  ]');
  select id into sid from public.samples where dataset_id=run.dataset_id and sample_index=1;
  opened := public.open_sample(run.dataset_id,sid);
  tags := jsonb_build_array((opened->'annotations'->0) - array['origin','tagged_by','tagged_at']);
  perform public.save_sample(sid,(opened->>'lock_token')::uuid,1,'An',tags);

  foreach denied in array array[viewer,outsider] loop
    begin
      perform public.create_assignment(run.dataset_id,'Invalid',denied);
      raise exception 'assigned to ineligible member';
    exception when raise_exception then assert sqlerrm like 'Choose a project member%'; end;
  end loop;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  aid := public.create_assignment(run.dataset_id,'Check again',member,'completed',2,3,1,'NAME','An',owner_id);
  assert (select total=1 and checked=0 from public.list_assignments(project) where id=aid);
  begin
    perform public.create_assignment(run.dataset_id,'Duplicate',member,'completed');
    raise exception 'created empty assignment';
  exception when raise_exception then assert sqlerrm like 'No available%'; end;
  second_id := public.create_assignment(run.dataset_id,'First pass',admin_id,'pending',2,4,1);
  assert (select sample_index from public.list_assignment_samples(second_id,false,-1,false,10))=2;
  extra_id := public.create_assignment(run.dataset_id,'Next batch',member,'pending',2,4,1);
  assert (select sample_index from public.list_assignment_samples(extra_id,false,-1,false,10))=3;
  extra_id := public.create_assignment(run.dataset_id,'Cross-check',member,'pending',3,3,p_include_assigned=>true);
  assert (select sample_index from public.list_assignment_samples(extra_id,false,-1,false,10))=2;
  begin
    perform public.complete_assignment_sample(aid,sid,2);
    raise exception 'admin completed for another user';
  exception when raise_exception then assert sqlerrm='Assignment item unavailable.'; end;

  foreach denied in array array[viewer,outsider,member] loop
    perform set_config('request.jwt.claim.sub',denied::text,true);
    assert not exists(select from public.list_assignments(project) where id=second_id);
    assert not exists(select from public.list_assignment_samples(second_id,false,-1,false,10));
    begin
      perform public.create_assignment(run.dataset_id,'Bad',member);
      raise exception 'unauthorized assignment';
    exception when raise_exception then assert sqlerrm='not_allowed'; end;
  end loop;
  perform set_config('request.jwt.claim.sub',member::text,true);
  assert (select count(*) from public.list_assignments(project))=3;
  opened := public.open_sample(run.dataset_id,sid);
  token := (opened->>'lock_token')::uuid;
  begin
    perform public.complete_assignment_sample(aid,sid,2,gen_random_uuid(),'An',tags);
    raise exception 'accepted invalid lock';
  exception when raise_exception then assert sqlerrm='lock_required'; end;
  assert (select checked from public.list_assignments(project) where id=aid)=0;
  assert public.complete_assignment_sample(aid,sid,2,token,'An',tags);
  assert (select checked from public.list_assignments(project) where id=aid)=1;
  assert (select completed_by=owner_id and version=2 from public.samples where id=sid);
  assert not exists(select from public.list_assignment_samples(aid,false,-1,false,1));
  assert (select id from public.list_assignment_samples(aid,true,2,true,1))=sid;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform public.manage_sample(sid,2,'approve');
  aid := public.create_assignment(run.dataset_id,'Locked',member,p_label=>'NAME',p_value=>'An');
  perform set_config('request.jwt.claim.sub',member::text,true);
  begin
    perform public.complete_assignment_sample(aid,sid,3,null,'Changed','[]');
    raise exception 'edited locked sample';
  exception when raise_exception then assert sqlerrm='sample_approved'; end;
  assert public.complete_assignment_sample(aid,sid,3);
  assert (select approved_at is not null and version=3 from public.samples where id=sid);
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  select id into sid from public.list_assignment_samples(second_id,false,-1,false,1);
  opened := public.open_sample(run.dataset_id,sid);
  token := (opened->>'lock_token')::uuid;
  begin
    perform public.complete_assignment_sample(second_id,sid,99,token,'An','[]');
    raise exception 'accepted stale version';
  exception when raise_exception then assert sqlerrm='stale_version'; end;
  assert public.complete_assignment_sample(second_id,sid,1,token,'An','[]');
  assert (select completed_by=admin_id and review_status='completed' from public.samples where id=sid);
  assert (select checked=1 from public.list_assignments(project) where id=second_id);
  perform set_config('request.jwt.claim.sub',member::text,true);
  assert (select checked=0 from public.list_assignments(project) where name='Cross-check');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  select id into sid from public.samples where dataset_id=run.dataset_id and sample_index=0;
  begin
    perform public.create_assignment(run.dataset_id,'Incomplete fold',owner_id,
      p_sample_ids=>array[sid,gen_random_uuid()]);
    raise exception 'accepted partial list';
  exception when raise_exception then assert sqlerrm like 'Some samples%'; end;
  assert not exists(select from public.list_assignments(project) where name='Incomplete fold');
  aid := public.create_assignment(run.dataset_id,'By ID',owner_id,p_sample_ids=>array[sid]);
  assert (select id=sid from public.list_assignment_samples(aid,false,-1,false,10));
  begin
    perform public.create_assignment(run.dataset_id,'Conflict',owner_id,p_sample_ids=>array[sid]);
    raise exception 'assigned twice';
  exception when raise_exception then assert sqlerrm like 'Some samples%'; end;
  perform public.delete_dataset(run.dataset_id);
  reset role;
  assert not exists(select from private.assignments where dataset_id=run.dataset_id);
  assert not exists(select from private.assignment_items where assignment_id=aid);
end;
$test$;
rollback;
