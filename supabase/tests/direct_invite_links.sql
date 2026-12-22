begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  recipient uuid := gen_random_uuid();
  other_user uuid := gen_random_uuid();
  project uuid;
  token uuid;
  row_id uuid;
  info record;
begin
  insert into auth.users(id,email,email_confirmed_at) values
    (owner_id, 'admin@example.org', now()), (other_user, 'other@example.org', now());
  project := private.bootstrap_project(owner_id, 'Direct invitations');
  assert not has_function_privilege('anon','public.create_invite_link(uuid,text,public.project_role)','execute');
  assert not has_function_privilege('authenticated','private.project_invitation(uuid,boolean)','execute');
  assert not has_column_privilege('authenticated','public.project_invitations','link_hash','select');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', other_user::text, true);
  begin
    perform public.create_invite_link(project, 'first@example.org','reviewer');
    raise exception 'outsider created link';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  token := public.create_invite_link(project, ' FIRST@example.org ', 'reviewer');
  select id into strict row_id from public.project_invitations where project_id = project;
  assert token <> row_id;
  set local role anon;
  assert not exists (select from public.inspect_invite_link(row_id));
  assert not exists (select from public.inspect_invite_link(gen_random_uuid()));
  select * into strict info from public.inspect_invite_link(token);
  assert not info.account_exists and info.email = 'first@example.org' and info.role = 'reviewer';
  reset role;
  insert into auth.users(id,email,email_confirmed_at,encrypted_password)
    values (recipient, 'first@example.org', now(), 'test');
  set local role service_role;
  assert (select account_exists from public.inspect_invite_link(token));
  set local role authenticated;
  begin
    perform public.project_invitation(token, true);
    raise exception 'accepted by inviter';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  perform set_config('request.jwt.claim.sub', recipient::text, true);
  begin
    perform public.project_invitation(row_id, true);
    raise exception 'accepted using public row ID';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  assert not exists (select from public.projects);
  perform public.project_invitation(token, true);
  assert (select role from public.project_members where user_id = recipient) = 'reviewer';
  assert not exists (select from public.inspect_invite_link(token));
  begin
    perform public.project_invitation(token, true);
    raise exception 'link reused';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  token := public.create_invite_link(project, 'other@example.org','viewer');
  assert (select account_exists from public.inspect_invite_link(token));
  delete from public.project_invitations where project_id = project;
  assert not exists (select from public.inspect_invite_link(token));
  token := public.create_invite_link(project, 'other@example.org','viewer');
  reset role;
  update public.project_invitations set expires_at = now() where project_id = project;
  assert not exists (select from public.inspect_invite_link(token));
  perform public.create_invite_link(project, 'other@example.org','viewer');
  assert not exists (select from public.inspect_invite_link(token));
end;
$test$;
rollback;
