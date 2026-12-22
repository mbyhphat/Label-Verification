begin;
do $test$
declare
  owner_id uuid := gen_random_uuid();
  admin_id uuid := gen_random_uuid();
  newcomer uuid := gen_random_uuid();
  existing uuid := gen_random_uuid();
  project uuid;
  invite uuid;
  second uuid;
begin
  insert into auth.users(id, email, email_confirmed_at) values
    (owner_id, 'owner@example.org', now()), (admin_id, 'admin@example.org', now()),
    (existing, 'existing@example.org', now());
  project := private.bootstrap_project(owner_id, 'Invitations');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, admin_id, 'admin');
  assert not has_table_privilege('authenticated', 'public.project_invitations', 'INSERT');
  assert not has_table_privilege('authenticated', 'public.project_invitations', 'UPDATE');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  begin
    perform public.create_invite_link(project, 'new@example.org', 'admin');
    raise exception 'admin granted admin';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.create_invite_link(project, 'admin@example.org', 'reviewer');
    raise exception 'invited a member';
  exception when raise_exception then assert sqlerrm = 'already_member'; end;
  invite := public.create_invite_link(project, 'new@example.org', 'reviewer');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  begin
    perform public.create_invite_link(project, 'new@example.org', 'admin');
    raise exception 'duplicate invite changed role';
  exception when raise_exception then assert sqlerrm = 'already_invited'; end;
  second := public.create_invite_link(project, 'existing@example.org', 'admin');
  reset role;
  insert into auth.users(id, email) values (newcomer, 'new@example.org');

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  delete from public.project_invitations where project_id = project and role = 'admin';
  assert (select count(*) from public.project_invitations where project_id = project) = 2;
  perform set_config('request.jwt.claim.sub', existing::text, true);
  assert not exists (select from public.project_invitations);
  assert not exists (select from public.list_project_members(project));
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  begin
    perform public.accept_invite_link(invite);
    raise exception 'unconfirmed email';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  reset role;
  update auth.users set email_confirmed_at = now() where id = newcomer;
  set local role authenticated;
  perform public.accept_invite_link(invite);
  assert (select role from public.project_members where user_id = newcomer) = 'reviewer';
  assert not exists (select from public.list_project_members(project));
  perform set_config('request.jwt.claim.sub', existing::text, true);
  perform public.accept_invite_link(second);
  assert (select email from public.list_project_members(project) where user_id = newcomer) = 'new@example.org';

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, newcomer, null);
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  invite := public.create_invite_link(project, 'new@example.org', 'viewer');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, admin_id, 'reviewer');
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  assert not exists (select from public.inspect_invite_link(invite));
  begin
    perform public.accept_invite_link(invite);
    raise exception 'demoted inviter';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  delete from public.project_invitations where project_id = project;
  assert not exists (select from public.project_invitations where project_id = project);
  invite := public.create_invite_link(project, 'new@example.org', 'reviewer');
  reset role;
  update public.project_invitations set expires_at = now() where project_id = project;
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  begin
    perform public.accept_invite_link(invite);
    raise exception 'expired invitation';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  second := public.create_invite_link(project, 'new@example.org', 'viewer');
  assert second <> invite;
  assert (select role from public.inspect_invite_link(second)) = 'viewer';
  update public.projects set archived_at = now() where id = project;
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  begin
    perform public.accept_invite_link(second);
    raise exception 'archived project';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
end;
$test$;
rollback;
