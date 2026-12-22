begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  viewer_id uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  entry jsonb;
  token uuid;
  item_id uuid;
begin
  insert into auth.users(id) values (owner_id),(admin_id),(viewer_id);
  project := private.bootstrap_project(owner_id,'Roles');
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  perform public.set_project_member(project,admin_id,'admin');
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform public.set_project_member(project,viewer_id,'viewer');
  begin
    perform public.set_project_member(project,viewer_id,'admin');
    raise exception 'admin escalated another user';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  run := public.begin_dataset_import(project,'sample',repeat('1',64),1);
  perform public.import_sample_batch(run.id,run.file_sha256,0,
    '[{"source_text":"Text","language":"en","privacy_mask":[]}]');
  perform set_config('request.jwt.claim.sub',viewer_id::text,true);
  assert (select count(*) from public.samples where dataset_id = run.dataset_id) = 1;
  assert not exists(select from public.import_runs where id = run.id);
  begin
    perform public.open_sample(run.dataset_id);
    raise exception 'viewer acquired lease';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.create_export_batch(run.dataset_id,'all');
    raise exception 'viewer exported';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  perform public.set_project_member(project,viewer_id,'reviewer');
  perform set_config('request.jwt.claim.sub',viewer_id::text,true);
  entry := public.open_sample(run.dataset_id);
  token := (entry ->> 'lock_token')::uuid;
  item_id := (entry ->> 'id')::uuid;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  begin
    perform public.manage_sample(item_id,1,'delete');
    raise exception 'deleted a busy sample';
  exception when raise_exception then assert sqlerrm = 'sample_busy'; end;
  perform public.set_project_member(project,viewer_id,null);
  perform set_config('request.jwt.claim.sub',viewer_id::text,true);
  assert not exists(select id from public.samples where dataset_id = run.dataset_id);
  begin
    perform public.save_sample(item_id,token,1,'Text','[]','completed');
    raise exception 'removed member saved';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  reset role;
end;
$test$;
rollback;
