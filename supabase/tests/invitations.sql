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
  result jsonb;
begin
  insert into auth.users(id, email, email_confirmed_at) values
    (owner_id, 'owner@example.org', now()), (admin_id, 'admin@example.org', now()),
    (existing, 'existing@example.org', now());
  project := private.bootstrap_project(owner_id, 'Invitations');
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, admin_id, 'admin');
  assert not has_function_privilege('authenticated',
    'public.reserve_project_invitation(uuid,uuid,text,public.project_role)', 'EXECUTE');
  assert not has_table_privilege('authenticated', 'public.project_invitations', 'INSERT');
  assert not has_table_privilege('authenticated', 'public.project_invitations', 'UPDATE');
  assert not has_column_privilege('authenticated', 'public.project_invitations', 'needs_password', 'SELECT');
  assert not has_function_privilege('anon', 'public.project_invitation(uuid,boolean)', 'EXECUTE');

  -- Exercise the internal reservation used for legacy email invitations.
  assert not has_function_privilege('service_role',
    'public.reserve_project_invitation(uuid,uuid,text,public.project_role)', 'EXECUTE');
  begin
    perform public.reserve_project_invitation(admin_id, project, 'new@example.org', 'admin');
    raise exception 'admin granted admin';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.reserve_project_invitation(existing, project, 'new@example.org', 'viewer');
    raise exception 'outsider sent invite';
  exception when raise_exception then assert sqlerrm = 'not_allowed'; end;
  begin
    perform public.reserve_project_invitation(owner_id, project, 'admin@example.org', 'reviewer');
    raise exception 'invited a member';
  exception when raise_exception then assert sqlerrm = 'already_member'; end;
  result := public.reserve_project_invitation(admin_id, project, ' New@Example.org ', 'reviewer');
  assert result->>'confirmed' = 'false';
  invite := (result->>'id')::uuid;
  begin
    perform public.reserve_project_invitation(owner_id, project, 'new@example.org', 'admin');
    raise exception 'duplicate invite changed role';
  exception when raise_exception then assert sqlerrm = 'already_invited'; end;
  result := public.reserve_project_invitation(owner_id, project, 'existing@example.org', 'admin');
  assert result->>'confirmed' = 'true';
  second := (result->>'id')::uuid;
  reset role;
  insert into auth.users(id, email, invited_at) values (newcomer, 'new@example.org', now());

  set local role authenticated;
  perform set_config('request.jwt.claim.sub', admin_id::text, true);
  delete from public.project_invitations where id = second;
  assert (select count(*) from public.project_invitations where project_id = project) = 2;
  perform set_config('request.jwt.claim.sub', existing::text, true);
  assert not exists (select from public.project_invitations);
  assert not exists (select from public.list_project_members(project));
  begin
    perform public.project_invitation(invite, true);
    raise exception 'wrong email';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  begin
    perform public.project_invitation(invite, true);
    raise exception 'unconfirmed email';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  reset role;
  update auth.users set encrypted_password = 'temporary' where id = newcomer;
  update auth.users set email_confirmed_at = now() where id = newcomer;
  set local role authenticated;
  assert (select needs_password from public.project_invitation(invite));
  begin
    perform public.project_invitation(invite, true);
    raise exception 'missing password';
  exception when raise_exception then assert sqlerrm = 'password_required'; end;
  assert not exists (select from public.projects);
  reset role;
  update auth.users set encrypted_password = 'test' where id = newcomer;
  set local role authenticated;
  perform public.project_invitation(invite, true);
  assert (select role from public.project_members where user_id = newcomer) = 'reviewer';
  assert not exists (select from public.list_project_members(project));
  begin
    perform public.project_invitation(invite, true);
    raise exception 'replayed invite';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  perform set_config('request.jwt.claim.sub', existing::text, true);
  assert not (select needs_password from public.project_invitation(second));
  perform public.project_invitation(second, true);
  assert (select email from public.list_project_members(project) where user_id = newcomer) = 'new@example.org';

  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  perform public.set_project_member(project, newcomer, null);
  reset role;
  invite := (public.reserve_project_invitation(admin_id, project, 'new@example.org', 'viewer')->>'id')::uuid;
  perform public.set_project_member(project, admin_id, 'reviewer');
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  begin
    perform public.project_invitation(invite, true);
    raise exception 'demoted inviter';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  perform set_config('request.jwt.claim.sub', owner_id::text, true);
  set local role authenticated;
  delete from public.project_invitations where id = invite;
  assert not exists (select from public.project_invitations where id = invite);
  reset role;
  invite := (public.reserve_project_invitation(owner_id, project, 'new@example.org', 'reviewer')->>'id')::uuid;
  update public.project_invitations set expires_at = now() where id = invite;
  perform set_config('request.jwt.claim.sub', newcomer::text, true);
  begin
    perform public.project_invitation(invite, true);
    raise exception 'expired invitation';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
  second := (public.reserve_project_invitation(owner_id, project, 'new@example.org', 'viewer')->>'id')::uuid;
  assert second <> invite;
  assert (select role from public.project_invitation(second)) = 'viewer';
  update public.projects set archived_at = now() where id = project;
  begin
    perform public.project_invitation(second, true);
    raise exception 'archived project';
  exception when raise_exception then assert sqlerrm = 'invitation_unavailable'; end;
end;
$test$;
rollback;
