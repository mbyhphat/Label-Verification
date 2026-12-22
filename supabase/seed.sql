-- Optional first project. Set workspace.owner_id to an existing Auth UUID
-- in this session before running the seed, or call private.bootstrap_project
-- from the SQL editor as the database operator after creating the account.
do $$
declare
  owner_id uuid := nullif(current_setting('workspace.owner_id', true), '')::uuid;
begin
  if owner_id is not null and not exists (
    select from public.project_members where user_id = owner_id and role = 'owner'
  ) then
    perform private.bootstrap_project(owner_id, 'Annotation Workspace');
  end if;
end;
$$;
