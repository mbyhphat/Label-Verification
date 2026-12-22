begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  reviewer uuid := gen_random_uuid();
  outsider uuid := gen_random_uuid();
  project uuid;
  other_project uuid;
begin
  insert into auth.users(id) values (owner_id),(admin_id),(reviewer),(outsider);
  project := private.bootstrap_project(owner_id, 'Review');
  other_project := private.bootstrap_project(owner_id, 'Other');
  assert not has_function_privilege('anon','public.set_project_member_name(uuid,uuid,text)','execute');
  assert not has_table_privilege('authenticated','public.project_member_names','insert,update,delete');
  set local role authenticated;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, admin_id, 'admin');
  perform public.set_project_member(project, reviewer, 'reviewer');
  perform public.set_project_member(other_project, reviewer, 'reviewer');
  perform public.set_project_member_name(project, owner_id, 'Owner');
  perform public.set_project_member_name(other_project, reviewer, 'Separate name');
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  perform public.set_project_member_name(project, admin_id, 'Manager');
  perform public.set_project_member_name(project, reviewer, '  Nguyễn An  ');
  assert (select display_name from public.project_member_names where user_id = reviewer) = 'Nguyễn An';
  begin
    perform public.set_project_member_name(project, owner_id, 'Changed');
    raise exception 'renamed owner';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.set_project_member_name(project, outsider, 'Unknown');
    raise exception 'named a nonmember';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.set_project_member_name(other_project, reviewer, 'Cross project');
    raise exception 'cross project edit';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.set_project_member_name(project, reviewer, repeat('x',81));
    raise exception 'overlong name';
  exception when raise_exception then assert sqlerrm = 'invalid_member_name'; end;
  perform public.set_project_member_name(project, reviewer, '   ');
  assert not exists (select from public.project_member_names where user_id = reviewer);
  perform public.set_project_member_name(project, reviewer, 'An');
  perform public.set_project_member_name(project, reviewer, 'An Trần');
  perform set_config('request.jwt.claim.sub', reviewer::text, true);
  assert (select display_name from public.project_member_names where user_id = reviewer and project_id = project) = 'An Trần';
  assert (select display_name from public.project_member_names where user_id = reviewer and project_id = other_project) = 'Separate name';
  begin
    perform public.set_project_member_name(project, reviewer, 'Me');
    raise exception 'reviewer renamed self';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  perform set_config('request.jwt.claim.sub', outsider::text, true);
  assert not exists (select from public.project_member_names);
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, reviewer, null);
  assert (select display_name from public.project_member_names where user_id = reviewer and project_id = project) = 'An Trần';
  perform set_config('request.jwt.claim.sub', reviewer::text, true);
  assert not exists (select from public.project_member_names where project_id = project);
end;
$test$;
rollback;
