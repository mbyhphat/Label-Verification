create table public.project_invitations (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  email text not null,
  role public.project_role not null check (role <> 'owner'),
  invited_by uuid not null references auth.users(id),
  needs_password boolean not null,
  expires_at timestamptz not null default now() + interval '7 days',
  unique (project_id, email)
);
create index invitations_awaiting_password on public.project_invitations(email) where needs_password;
alter table public.project_invitations enable row level security;
revoke all on public.project_invitations from public, anon, authenticated;
grant select (id, project_id, email, role, expires_at), delete on public.project_invitations to authenticated;
grant select, delete on public.project_invitations to service_role;
create policy read_invitations on public.project_invitations for select to authenticated
  using (private.has_role(project_id, 'admin'));
create policy cancel_invitations on public.project_invitations for delete to authenticated
  using (private.has_role(project_id, 'admin') and (role <> 'admin' or private.has_role(project_id, 'owner')));

-- Auth can assign a random password while verifying an invite. Only a password
-- change AFTER confirmation completes setup, including for concurrent invites.
create function private.complete_invited_password()
returns trigger language plpgsql security definer set search_path = pg_catalog
as $$
begin
  update public.project_invitations set needs_password = false
    where email = lower(new.email) and needs_password;
  return new;
end;
$$;
revoke all on function private.complete_invited_password() from public, anon, authenticated;
create trigger complete_invited_password after update of encrypted_password on auth.users
  for each row when (old.email_confirmed_at is not null
    and new.encrypted_password is distinct from old.encrypted_password
    and nullif(new.encrypted_password, '') is not null)
  execute function private.complete_invited_password();

-- The Edge Function verifies the caller and keeps Auth account lookup server-side.
create function public.reserve_project_invitation(
  p_actor uuid, p_project uuid, p_email text, p_role public.project_role
) returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target uuid;
  invitation uuid;
  confirmed boolean;
begin
  perform 1 from public.projects where id = p_project and archived_at is null for update;
  if not found or p_role is null or p_role = 'owner' or not exists (
    select from public.project_members where project_id = p_project and user_id = p_actor
      and (role = 'owner' or (role = 'admin' and p_role <> 'admin'))
  ) then raise exception 'not_allowed'; end if;

  p_email := lower(btrim(p_email));
  if p_email is null or length(p_email) > 254 or p_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'
    then raise exception 'invalid_email'; end if;
  select id, email_confirmed_at is not null into target, confirmed from auth.users where lower(email) = p_email;
  if exists (select from public.project_members where project_id = p_project and user_id = target)
    then raise exception 'already_member'; end if;

  insert into public.project_invitations(project_id, email, role, invited_by, needs_password)
    values (p_project, p_email, p_role, p_actor, confirmed is not true or exists (
      select from public.project_invitations where email = p_email and needs_password
    ))
    on conflict (project_id, email) do update set
      id = excluded.id, role = excluded.role, invited_by = excluded.invited_by,
      needs_password = excluded.needs_password, expires_at = excluded.expires_at
    where project_invitations.expires_at <= now()
    returning id into invitation;
  if invitation is null then raise exception 'already_invited'; end if;
  return jsonb_build_object('id', invitation, 'confirmed', coalesce(confirmed, false));
end;
$$;
revoke all on function public.reserve_project_invitation(uuid, uuid, text, public.project_role) from public, anon, authenticated;
grant execute on function public.reserve_project_invitation(uuid, uuid, text, public.project_role) to service_role;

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

-- Inspect and accept use the same checks. A link alone never grants access.
create function public.project_invitation(p_id uuid, p_accept boolean default false)
returns table(project_id uuid, project_name text, role public.project_role, needs_password boolean)
language plpgsql security definer set search_path = pg_catalog
as $$
declare
  invitation public.project_invitations;
  actor uuid := auth.uid();
begin
  select i.* into invitation from public.project_invitations i
    join auth.users u on u.id = actor and lower(u.email) = i.email
    where i.id = p_id and i.expires_at > now() and u.email_confirmed_at is not null
    for update of i;
  if not found then raise exception 'invitation_unavailable'; end if;

  select p.name into project_name from public.projects p
    join public.project_members m on m.project_id = p.id and m.user_id = invitation.invited_by
    where p.id = invitation.project_id and p.archived_at is null
      and (m.role = 'owner' or (m.role = 'admin' and invitation.role <> 'admin'))
    for share of p, m;
  if not found then raise exception 'invitation_unavailable'; end if;
  project_id := invitation.project_id;
  role := invitation.role;
  needs_password := invitation.needs_password;
  if p_accept then
    if needs_password then raise exception 'password_required'; end if;
    insert into public.project_members(project_id, user_id, role)
      values (invitation.project_id, actor, invitation.role) on conflict do nothing;
    delete from public.project_invitations where id = p_id;
  end if;
  return next;
end;
$$;
revoke all on function public.project_invitation(uuid, boolean) from public, anon, authenticated;
grant execute on function public.project_invitation(uuid, boolean) to authenticated;
