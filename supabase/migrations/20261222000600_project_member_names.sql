-- Keep attribution when a member leaves, independently of their access.
create table public.project_member_names (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (length(display_name) between 1 and 80 and display_name !~ '[[:cntrl:]]'),
  primary key (project_id, user_id)
);
alter table public.project_member_names enable row level security;
revoke all on public.project_member_names from public, anon, authenticated;
grant select on public.project_member_names to authenticated;
create policy members_read_names on public.project_member_names for select to authenticated
  using (private.has_role(project_id, 'viewer'));

create function public.set_project_member_name(p_project uuid, p_user uuid, p_name text)
returns void language plpgsql security definer set search_path = pg_catalog
as $$
declare
  target_role public.project_role;
  cleaned text := nullif(btrim(p_name), '');
begin
  perform 1 from public.projects where id = p_project for update;
  select role into target_role from public.project_members
    where project_id = p_project and user_id = p_user;
  if not found or not private.has_role(p_project, 'admin')
    or (target_role in ('owner','admin') and p_user <> auth.uid() and not private.has_role(p_project, 'owner'))
    then raise exception 'not_allowed'; end if;

  if cleaned is null then
    delete from public.project_member_names where project_id = p_project and user_id = p_user;
  else
    if length(cleaned) > 80 or cleaned ~ '[[:cntrl:]]' then raise exception 'invalid_member_name'; end if;
    insert into public.project_member_names(project_id, user_id, display_name)
      values (p_project, p_user, cleaned)
      on conflict (project_id, user_id) do update set display_name = excluded.display_name;
  end if;
end;
$$;
revoke all on function public.set_project_member_name(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_project_member_name(uuid, uuid, text) to authenticated;
