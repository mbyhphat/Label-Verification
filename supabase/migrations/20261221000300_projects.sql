-- Only a database operator can bootstrap a workspace without a prior membership.
create function private.bootstrap_project(p_owner uuid, p_name text)
returns uuid language plpgsql set search_path = pg_catalog
as $$
declare
  result uuid;
begin
  insert into public.projects(name, created_by) values (btrim(p_name), p_owner) returning id into result;
  insert into public.project_members(project_id, user_id, role) values (result, p_owner, 'owner');
  return result;
end;
$$;
revoke all on function private.bootstrap_project(uuid, text) from public, anon, authenticated;

create function public.create_project(p_name text)
returns uuid language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if not exists (select from public.project_members where user_id = auth.uid() and role in ('admin','owner')) then
    raise exception 'not_allowed';
  end if;
  return private.bootstrap_project(auth.uid(), p_name);
end;
$$;
revoke all on function public.create_project(text) from public, anon, authenticated;
grant execute on function public.create_project(text) to authenticated;

-- A null role removes a member. Admins can manage reviewers and viewers only.
create function public.set_project_member(p_project_id uuid, p_user_id uuid, p_role public.project_role)
returns void language plpgsql security definer set search_path = pg_catalog
as $$
declare
  previous_role public.project_role;
begin
  perform 1 from public.projects where id = p_project_id for update;
  select role into previous_role from public.project_members
    where project_id = p_project_id and user_id = p_user_id;
  if not private.has_role(p_project_id, 'admin') or p_user_id = auth.uid()
     or p_role = 'owner' or previous_role = 'owner'
     or ((p_role = 'admin' or previous_role = 'admin') and not private.has_role(p_project_id, 'owner')) then
    raise exception 'not_allowed';
  end if;
  if p_role is null then
    delete from public.project_members where project_id = p_project_id and user_id = p_user_id;
  else
    insert into public.project_members(project_id, user_id, role) values (p_project_id, p_user_id, p_role)
    on conflict (project_id, user_id) do update set role = excluded.role;
  end if;
end;
$$;
revoke all on function public.set_project_member(uuid, uuid, public.project_role) from public, anon, authenticated;
grant execute on function public.set_project_member(uuid, uuid, public.project_role) to authenticated;

create function public.add_project_labels(p_project_id uuid, p_labels text[])
returns void language plpgsql security definer set search_path = pg_catalog
as $$
begin
  if not private.has_role(p_project_id, 'admin') then raise exception 'not_allowed'; end if;
  insert into public.project_labels(project_id, label)
    select distinct p_project_id, btrim(label) from unnest(p_labels) as labels(label)
    on conflict do nothing;
end;
$$;
revoke all on function public.add_project_labels(uuid, text[]) from public, anon, authenticated;
grant execute on function public.add_project_labels(uuid, text[]) to authenticated;
