-- Membership is fixed at creation. A completed sample still needs a check in each new assignment.
create table private.assignments (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references public.datasets on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  assignee uuid not null references auth.users,
  created_by uuid not null references auth.users,
  created_at timestamptz not null default now()
);
create index assignments_dataset on private.assignments(dataset_id);

create table private.assignment_items (
  assignment_id uuid references private.assignments on delete cascade,
  sample_id uuid not null references public.samples on delete cascade,
  sample_index integer not null,
  checked_at timestamptz,
  checked_version integer,
  primary key (assignment_id, sample_index)
);
create index assignment_sample on private.assignment_items(sample_id, assignment_id);
revoke all on private.assignments, private.assignment_items from public, anon, authenticated;

create function public.create_assignment(
  p_dataset uuid, p_name text, p_assignee uuid, p_status public.review_status default null,
  p_first integer default 1, p_last integer default null, p_count integer default null,
  p_label text default null, p_value text default null, p_reviewer uuid default null,
  p_include_assigned boolean default false
) returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  project uuid;
  result uuid;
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
  if not found then raise exception 'No available samples match these filters.'; end if;
  return result;
end;
$$;

create function public.list_assignments(p_project uuid)
returns table (id uuid, dataset_id uuid, dataset text, name text, assignee uuid,
  created_at timestamptz, total bigint, checked bigint)
language sql stable security definer set search_path = pg_catalog as $$
  select a.id, d.id, d.name, a.name, a.assignee, a.created_at,
    count(s.id), count(i.checked_at) filter (where s.id is not null)
  from private.assignments a join public.datasets d on a.dataset_id = d.id
  left join private.assignment_items i on i.assignment_id = a.id
  left join public.samples s on s.id = i.sample_id and s.deleted_at is null
  where d.project_id = p_project and d.ready_at is not null
    and (private.has_role(p_project, 'admin') or
      (a.assignee = auth.uid() and private.has_role(p_project, 'reviewer')))
  group by a.id, d.id order by a.created_at desc, a.id;
$$;

create function public.list_assignment_samples(
  p_assignment uuid, p_checked boolean, p_cursor integer, p_backward boolean, p_limit integer
) returns table (
  id uuid, sample_index integer, preview text, language text, tag_count integer,
  review_status public.review_status, version integer, updated_by uuid, completed_by uuid,
  approved_at timestamptz, locked_by uuid, locked_until timestamptz
) language sql stable security definer set search_path = pg_catalog as $$
  with items as not materialized (
    select i.sample_index, s.id, s.text, s.language, s.annotations, s.review_status, s.version,
      s.updated_by, s.completed_by, s.approved_at, s.locked_by, s.locked_until
    from private.assignments a join private.assignment_items i on i.assignment_id = a.id
    join public.samples s on s.id = i.sample_id and s.dataset_id = a.dataset_id
    where a.id = p_assignment and s.deleted_at is null and (i.checked_at is not null) = p_checked
      and (private.dataset_access(a.dataset_id,'admin') or
        (a.assignee = auth.uid() and private.dataset_access(a.dataset_id,'reviewer')))
  ), page as (
    (select * from items where not p_backward and sample_index > p_cursor
      order by sample_index limit greatest(1, least(p_limit,51)))
    union all
    (select * from items where p_backward and sample_index < p_cursor
      order by sample_index desc limit greatest(1, least(p_limit,51)))
  )
  select p.id, p.sample_index, left(p.text,160), p.language, jsonb_array_length(p.annotations),
    p.review_status, p.version, p.updated_by, p.completed_by, p.approved_at, p.locked_by, p.locked_until
  from page p order by case when p_backward then -p.sample_index else p.sample_index end;
$$;

create function public.complete_assignment_sample(
  p_assignment uuid, p_sample_id uuid, p_version integer,
  p_token uuid default null, p_text text default null, p_annotations jsonb default null
) returns boolean language plpgsql security definer set search_path = pg_catalog as $$
declare
  current_version integer;
  approved timestamptz;
begin
  select s.version, s.approved_at into current_version, approved
  from private.assignments a join private.assignment_items i on i.assignment_id = a.id
  join public.samples s on s.id = i.sample_id and s.dataset_id = a.dataset_id
  where a.id = p_assignment and a.assignee = auth.uid() and private.dataset_access(a.dataset_id,'reviewer')
    and s.id = p_sample_id and s.deleted_at is null and i.checked_at is null
  for update of s, i;
  if not found then raise exception 'Assignment item unavailable.'; end if;
  if current_version is distinct from p_version then raise exception 'stale_version'; end if;
  if approved is null then
    current_version := (public.save_sample(p_sample_id, p_token, p_version, p_text, p_annotations) ->> 'version')::integer;
  elsif p_token is not null or p_text is not null or p_annotations is not null then
    raise exception 'sample_approved';
  end if;
  update private.assignment_items set checked_at = now(), checked_version = current_version
    where assignment_id = p_assignment and sample_id = p_sample_id;
  return true;
end;
$$;

revoke all on function public.create_assignment(uuid,text,uuid,public.review_status,integer,integer,integer,text,text,uuid,boolean),
  public.list_assignments(uuid), public.list_assignment_samples(uuid,boolean,integer,boolean,integer),
  public.complete_assignment_sample(uuid,uuid,integer,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.create_assignment(uuid,text,uuid,public.review_status,integer,integer,integer,text,text,uuid,boolean),
  public.list_assignments(uuid), public.list_assignment_samples(uuid,boolean,integer,boolean,integer),
  public.complete_assignment_sample(uuid,uuid,integer,uuid,text,jsonb) to authenticated;
