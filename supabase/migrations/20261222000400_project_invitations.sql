create table public.project_invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null,
  role public.project_role not null check (role <> 'owner'),
  invited_by uuid not null references auth.users(id),
  link_hash bytea not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  unique (project_id, email)
);
alter table public.project_invitations enable row level security;
revoke all on public.project_invitations from public, anon, authenticated;
grant select (id, project_id, email, role, expires_at), delete on public.project_invitations to authenticated;
create policy read_invitations on public.project_invitations for select to authenticated
  using (private.has_role(project_id, 'admin'));
create policy cancel_invitations on public.project_invitations for delete to authenticated
  using (private.has_role(project_id, 'admin') and (role <> 'admin' or private.has_role(project_id, 'owner')));

-- Only project administrators can see member email addresses.
create function public.list_project_members(p_project uuid)
returns table(user_id uuid, role public.project_role, email text)
language sql stable security definer set search_path = pg_catalog
as $$
  select m.user_id, m.role, u.email::text
    from public.project_members m join auth.users u on u.id = m.user_id
    where m.project_id = p_project and private.has_role(p_project, 'admin')
    order by m.role, u.email;
$$;
revoke all on function public.list_project_members(uuid) from public, anon, authenticated;
grant execute on function public.list_project_members(uuid) to authenticated;

create function public.create_invite_link(p_project uuid, p_email text, p_role public.project_role)
returns uuid language plpgsql security definer set search_path = pg_catalog
as $$
declare
  token uuid := gen_random_uuid();
  actor uuid := auth.uid();
begin
  perform 1 from public.projects where id = p_project and archived_at is null for update;
  if not found or p_role is null or p_role = 'owner' or not exists (
    select from public.project_members where project_id = p_project and user_id = actor
      and (role = 'owner' or (role = 'admin' and p_role <> 'admin'))
  ) then raise exception 'not_allowed'; end if;

  p_email := lower(btrim(p_email));
  if p_email is null or length(p_email) > 254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    then raise exception 'invalid_email'; end if;
  if exists (
    select from public.project_members m join auth.users u on u.id = m.user_id
    where m.project_id = p_project and lower(u.email) = p_email
  ) then raise exception 'already_member'; end if;

  insert into public.project_invitations(project_id, email, role, invited_by, link_hash)
    values (p_project, p_email, p_role, actor, sha256(uuid_send(token)))
    on conflict (project_id, email) do update set
      id = excluded.id, role = excluded.role, invited_by = excluded.invited_by,
      link_hash = excluded.link_hash, expires_at = excluded.expires_at
    where project_invitations.expires_at <= now();
  if not found then raise exception 'already_invited'; end if;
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

-- Recheck membership authority and lock the invitation until it is consumed.
create function public.accept_invite_link(p_token uuid)
returns uuid language plpgsql security definer set search_path = pg_catalog
as $$
declare
  invitation public.project_invitations;
  actor uuid := auth.uid();
begin
  select i.* into invitation from public.project_invitations i
    join auth.users u on u.id = actor and lower(u.email) = i.email
    join public.projects p on p.id = i.project_id
    join public.project_members m on m.project_id = p.id and m.user_id = i.invited_by
    where i.link_hash = sha256(uuid_send(p_token)) and i.expires_at > now()
      and u.email_confirmed_at is not null and p.archived_at is null
      and (m.role = 'owner' or (m.role = 'admin' and i.role <> 'admin'))
    for update of i for share of p, m;
  if not found then raise exception 'invitation_unavailable'; end if;

  insert into public.project_members(project_id, user_id, role)
    values (invitation.project_id, actor, invitation.role) on conflict do nothing;
  delete from public.project_invitations where id = invitation.id;
  return invitation.project_id;
end;
$$;
revoke all on function public.accept_invite_link(uuid) from public, anon, authenticated;
grant execute on function public.accept_invite_link(uuid) to authenticated;
