begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  viewer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  denied uuid;
  project uuid;
  run public.import_runs;
  sample uuid;
  assignment uuid;
  batch public.export_batches;
begin
  insert into auth.users(id) values (owner_id),(admin_id),(reviewer),(viewer),(outsider);
  project := private.bootstrap_project(owner_id, 'Rename');
  perform private.bootstrap_project(outsider, 'Outside');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  assert not has_function_privilege('anon','public.rename_dataset(uuid,text)','execute');
  perform public.set_project_member(project,admin_id,'admin');
  perform public.set_project_member(project,reviewer,'reviewer');
  perform public.set_project_member(project,viewer,'viewer');
  run := public.begin_dataset_import(project,'Original',repeat('a',64),1);
  perform public.begin_dataset_import(project,'Taken',repeat('b',64),1);
  perform public.rename_dataset(run.dataset_id,'In progress');
  assert (select name='In progress' from public.datasets where id=run.dataset_id);
  perform public.import_sample_batch(run.id,run.file_sha256,0,
    '[{"source_text":"An","language":"vi","privacy_mask":[]}]');
  select id into strict sample from public.samples where dataset_id=run.dataset_id;
  assignment := public.create_assignment(run.dataset_id,'Check',reviewer);
  batch := public.create_export_batch(run.dataset_id,'all');

  foreach denied in array array[reviewer,viewer,outsider] loop
    perform set_config('request.jwt.claim.sub',denied::text,true);
    begin
      perform public.rename_dataset(run.dataset_id,'Unauthorized');
      raise exception 'unauthorized rename';
    exception when raise_exception then assert sqlerrm='not_allowed'; end;
  end loop;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  begin
    perform public.rename_dataset(run.dataset_id,E' \t\n ');
    raise exception 'accepted blank name';
  exception when raise_exception then assert sqlerrm='invalid_dataset_name'; end;
  begin
    perform public.rename_dataset(run.dataset_id,' Taken ');
    raise exception 'accepted duplicate name';
  exception when raise_exception then assert sqlerrm='dataset_name_taken'; end;
  assert (select name='In progress' from public.datasets where id=run.dataset_id);
  perform public.rename_dataset(run.dataset_id,'  Dữ liệu mới  ');
  assert (select dataset='Dữ liệu mới' and dataset_id=run.dataset_id from public.list_assignments(project) where id=assignment);
  assert (select sample_id=sample and version=1 from public.read_export_page(batch.id));
  assert (select id=sample from public.list_assignment_samples(assignment,false,-1,false,10));
  assert (public.begin_dataset_import(project,'Original',run.file_sha256,1)).id=run.id;
  reset role;
end;
$test$;
rollback;
