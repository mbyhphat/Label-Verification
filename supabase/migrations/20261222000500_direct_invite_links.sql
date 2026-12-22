-- Keep existing email invitations usable, but never turn their public row IDs
-- into account setup credentials. Only the creator receives the raw link token.
alter table public.project_invitations add column link_hash bytea unique;
revoke execute on function public.reserve_project_invitation(uuid, uuid, text, public.project_role) from service_role;

create function public.create_invite_link(p_project uuid, p_email text, p_role public.project_role)
returns uuid language plpgsql security definer set search_path = pg_catalog
as $$
declare
  token uuid := gen_random_uuid();
  reservation jsonb;
begin
  reservation := public.reserve_project_invitation(auth.uid(), p_project, p_email, p_role);
  -- A direct signup creates the Auth user with a password already set.
  update public.project_invitations set link_hash = sha256(uuid_send(token)), needs_password = false
    where id = (reservation->>'id')::uuid;
  return token;
end;
$$;
revoke all on function public.create_invite_link(uuid, text, public.project_role) from public, anon, authenticated;
grant execute on function public.create_invite_link(uuid, text, public.project_role) to authenticated;

-- The recipient can inspect a valid link before signing in. Neither the client
-- nor the signup endpoint can supply a different email, project or role.
create function public.inspect_invite_link(p_token uuid)
returns table(email text, project_name text, role public.project_role, account_exists boolean)
language sql stable security definer set search_path = pg_catalog
as $$
  select i.email, p.name, i.role, exists (select from auth.users u where lower(u.email) = i.email)
  from public.project_invitations i join public.projects p on p.id = i.project_id
    join public.project_members m on m.project_id = i.project_id and m.user_id = i.invited_by
  where i.link_hash = sha256(uuid_send(p_token)) and i.expires_at > now() and p.archived_at is null
    and (m.role = 'owner' or (m.role = 'admin' and i.role <> 'admin'));
$$;
revoke all on function public.inspect_invite_link(uuid) from public;
grant execute on function public.inspect_invite_link(uuid) to anon, authenticated, service_role;

-- Keep the existing membership checks, locking and single-use deletion.
alter function public.project_invitation(uuid, boolean) set schema private;
revoke all on function private.project_invitation(uuid, boolean) from public, anon, authenticated;
create function public.project_invitation(p_id uuid, p_accept boolean default false)
returns table(project_id uuid, project_name text, role public.project_role, needs_password boolean)
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  invitation uuid;
begin
  select i.id into invitation from public.project_invitations i
    where i.link_hash = sha256(uuid_send(p_id)) or (i.link_hash is null and i.id = p_id);
  if not found then raise exception 'invitation_unavailable'; end if;
  return query select * from private.project_invitation(invitation, p_accept);
end;
$$;
revoke all on function public.project_invitation(uuid, boolean) from public, anon, authenticated;
grant execute on function public.project_invitation(uuid, boolean) to authenticated;
