-- Read IDs and versions from the frozen batch, even after edits or deletion.
drop function public.read_export_page(uuid, integer, integer);
create function public.read_export_page(p_batch_id uuid, p_after integer default -1, p_limit integer default 250)
returns table (sample_index integer, payload jsonb, sample_id uuid, version integer)
language sql stable security definer set search_path = pg_catalog
as $$
  select i.sample_index, e.payload, i.sample_id, i.version
  from public.export_batch_items i join private.export_snapshots e using(sample_id, version)
  where i.batch_id = p_batch_id and i.sample_index > p_after
    and exists (select from public.export_batches b where b.id = p_batch_id
      and private.dataset_access(b.dataset_id, 'admin'))
  order by i.sample_index limit greatest(1, least(p_limit, 500));
$$;
revoke all on function public.read_export_page(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.read_export_page(uuid, integer, integer) to authenticated;

-- POST the UUIDs in batches. The samples read policy excludes inaccessible and deleted rows.
create function public.list_id_samples(p_dataset_id uuid, p_ids uuid[])
returns table (
  id uuid, sample_index integer, preview text, language text, tag_count integer,
  review_status public.review_status, version integer, updated_by uuid, completed_by uuid,
  approved_at timestamptz, locked_by uuid, locked_until timestamptz
) language sql stable security invoker set search_path = pg_catalog as $$
  select s.id, s.sample_index, left(s.text, 160), s.language, jsonb_array_length(s.annotations),
    s.review_status, s.version, s.updated_by, s.completed_by, s.approved_at, s.locked_by, s.locked_until
  from public.samples s
  where s.dataset_id = p_dataset_id and s.id = any(p_ids)
  order by s.sample_index;
$$;
revoke all on function public.list_id_samples(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.list_id_samples(uuid, uuid[]) to authenticated;

-- Require an exact match for an explicit list so a fold cannot be silently truncated.
drop function public.create_assignment(uuid,text,uuid,public.review_status,integer,integer,integer,text,text,uuid,boolean);
create function public.create_assignment(
  p_dataset uuid, p_name text, p_assignee uuid, p_status public.review_status default null,
  p_first integer default 1, p_last integer default null, p_count integer default null,
  p_label text default null, p_value text default null, p_reviewer uuid default null,
  p_include_assigned boolean default false, p_sample_ids uuid[] default null
) returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  project uuid;
  result uuid;
  assigned integer;
begin
  if not private.dataset_access(p_dataset, 'admin') then raise exception 'not_allowed'; end if;
  select project_id into project from public.datasets where id = p_dataset for update;
  if not exists (select from public.project_members
      where project_id = project and user_id = p_assignee and role <= 'reviewer')
    then raise exception 'Choose a project member with review access.'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 160
    or p_first is null or p_first < 1 or p_last < p_first or p_count < 1
    or (p_value is not null and p_label is null)
    then raise exception 'Check the assignment name, sample range and filters.'; end if;

  insert into private.assignments(dataset_id, name, assignee, created_by)
    values (p_dataset, btrim(p_name), p_assignee, auth.uid()) returning id into result;
  insert into private.assignment_items(assignment_id, sample_id, sample_index)
    select result, s.id, s.sample_index
    from public.samples s
    where s.dataset_id = p_dataset and s.deleted_at is null
      and (p_sample_ids is null or s.id = any(p_sample_ids))
      and s.sample_index >= p_first - 1 and (p_last is null or s.sample_index < p_last)
      and (p_status is null or s.review_status = p_status)
      and (p_reviewer is null or s.completed_by = p_reviewer)
      and (p_label is null or s.annotations @> jsonb_build_array(
        jsonb_strip_nulls(jsonb_build_object('label', p_label, 'value', p_value))))
      and not exists (
        select from private.assignment_items i join private.assignments a on a.id = i.assignment_id
        join public.project_members m on m.project_id = project and m.user_id = a.assignee and m.role <= 'reviewer'
        where i.sample_id = s.id and i.checked_at is null
          and (not p_include_assigned or a.assignee = p_assignee)
      )
    order by s.sample_index limit p_count;
  get diagnostics assigned = row_count;
  if p_sample_ids is not null and assigned <> cardinality(p_sample_ids) then
    raise exception 'Some samples are unavailable or already assigned. No assignment was created.';
  end if;
  if not found then raise exception 'No available samples match these filters.'; end if;
  return result;
end;
$$;
revoke all on function public.create_assignment(uuid,text,uuid,public.review_status,integer,integer,integer,text,text,uuid,boolean,uuid[])
  from public, anon, authenticated;
grant execute on function public.create_assignment(uuid,text,uuid,public.review_status,integer,integer,integer,text,text,uuid,boolean,uuid[])
  to authenticated;
