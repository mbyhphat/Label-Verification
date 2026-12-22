revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;

-- Role ordering is defined by project_role. Archived projects are read-only.
create function private.has_role(p_project_id uuid, p_minimum public.project_role)
returns boolean language sql stable security definer set search_path = pg_catalog
as $$
  select exists (
    select from public.project_members m join public.projects p on p.id = m.project_id
    where m.project_id = p_project_id and m.user_id = auth.uid()
      and m.role <= p_minimum and (p_minimum = 'viewer' or p.archived_at is null)
  );
$$;
revoke all on function private.has_role(uuid, public.project_role) from public, anon, authenticated;
grant execute on function private.has_role(uuid, public.project_role) to authenticated;

create function private.dataset_access(p_dataset_id uuid, p_minimum public.project_role)
returns boolean language sql stable security definer set search_path = pg_catalog
as $$
  select exists (
    select from public.datasets where id = p_dataset_id and ready_at is not null
      and private.has_role(project_id, p_minimum)
  );
$$;
revoke all on function private.dataset_access(uuid, public.project_role) from public, anon, authenticated;
grant execute on function private.dataset_access(uuid, public.project_role) to authenticated;

grant select on public.projects, public.project_members, public.project_labels,
  public.datasets, public.import_runs, public.audit_events, public.export_batches,
  public.export_batch_items to authenticated;
-- Session tokens are never readable through the table API.
grant select (id, dataset_id, sample_index, language, original_text, original_annotations,
  text, annotations, review_status, version, locked_by, locked_until, updated_by,
  updated_at, completed_by, completed_at, approved_by, approved_at) on public.samples to authenticated;

create policy members_read_projects on public.projects for select to authenticated
  using (private.has_role(id, 'viewer'));
create policy members_read_team on public.project_members for select to authenticated
  using (private.has_role(project_id, 'viewer'));
create policy members_read_labels on public.project_labels for select to authenticated
  using (private.has_role(project_id, 'viewer'));
create policy members_read_datasets on public.datasets for select to authenticated
  using (case when ready_at is null then private.has_role(project_id, 'admin')
              else private.has_role(project_id, 'viewer') end);
create policy admins_read_imports on public.import_runs for select to authenticated
  using (private.has_role(project_id, 'admin'));
create policy members_read_samples on public.samples for select to authenticated
  using (deleted_at is null and private.dataset_access(dataset_id, 'viewer'));
create policy members_read_history on public.audit_events for select to authenticated
  using (private.dataset_access(dataset_id, 'viewer'));
create policy admins_read_exports on public.export_batches for select to authenticated
  using (private.dataset_access(dataset_id, 'admin'));
create policy admins_read_batch_items on public.export_batch_items for select to authenticated
  using (exists (select from public.export_batches b where b.id = batch_id));
