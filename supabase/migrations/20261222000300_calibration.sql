-- Calibration has no write path to production samples, history or exports.
create table private.calibration_rounds (
  id uuid primary key default gen_random_uuid(),
  dataset_id uuid not null references public.datasets,
  name text not null check (length(btrim(name)) between 1 and 160),
  instructions text not null,
  phase text not null check (phase in ('draft','active','discussion','closed')),
  size integer not null check (size > 0),
  labels text[] not null,
  indices integer[] not null,
  participants uuid[] not null,
  submitted uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create table private.calibration_items (
  round_id uuid references private.calibration_rounds,
  sample_index integer,
  language text not null,
  text text not null,
  original jsonb not null,
  decision jsonb,
  note text,
  primary key (round_id, sample_index)
);

create table private.calibration_answers (
  round_id uuid,
  sample_index integer,
  reviewer uuid references auth.users,
  annotations jsonb not null,
  version integer not null default 1,
  primary key (round_id, sample_index, reviewer),
  foreign key (round_id, sample_index) references private.calibration_items
);

revoke all on private.calibration_rounds, private.calibration_items, private.calibration_answers
  from public, anon, authenticated;

create function public.configure_calibration(
  p_dataset uuid, p_name text, p_instructions text, p_size integer, p_labels text[],
  p_indices integer[], p_members uuid[], p_start boolean, p_round uuid default null
) returns uuid language plpgsql security definer set search_path = pg_catalog as $$
declare
  project uuid;
  rid uuid;
  picked integer;
begin
  select project_id into project from public.datasets where id = p_dataset;
  if not private.dataset_access(p_dataset, 'admin') then raise exception 'not_allowed'; end if;
  if cardinality(p_members) < 2 or cardinality(p_members) is distinct from
    (select count(*) from public.project_members where project_id = project
      and role <= 'reviewer' and user_id = any(p_members))
  then raise exception 'Choose at least two distinct project reviewers.'; end if;
  if cardinality(p_indices) > 0 and (cardinality(p_indices) <> p_size or cardinality(p_labels) > 0)
    or cardinality(p_labels) <> (select count(*) from public.project_labels
      where project_id = project and label = any(p_labels))
  then raise exception 'Invalid sample selection.'; end if;

  if p_round is null then
    insert into private.calibration_rounds(dataset_id,name,instructions,phase,size,labels,indices,participants)
      values (p_dataset,btrim(p_name),p_instructions,'draft',p_size,p_labels,p_indices,p_members)
      returning id into rid;
  else
    update private.calibration_rounds r set dataset_id=p_dataset, name=btrim(p_name),
      instructions=p_instructions, size=p_size, labels=p_labels, indices=p_indices, participants=p_members
      where r.id=p_round and phase='draft' and exists
        (select from public.datasets d where d.id=r.dataset_id and d.project_id=project)
      returning id into rid;
    if not found then raise exception 'Draft unavailable. Refresh the workspace.'; end if;
  end if;
  if p_start then
    insert into private.calibration_items(round_id,sample_index,language,text,original)
      select rid,s.sample_index,s.language,s.original_text,s.original_annotations
      from public.samples s where s.dataset_id=p_dataset and s.deleted_at is null
        and (cardinality(p_indices)=0 or s.sample_index=any(p_indices))
        and (cardinality(p_labels)=0 or exists (
          select from jsonb_array_elements(s.original_annotations) tag where tag->>'label'=any(p_labels)))
      order by random() limit p_size;
    get diagnostics picked = row_count;
    if picked <> p_size then
      raise exception 'Only % matching samples available. Check sample numbers or reduce the size.', picked;
    end if;
    update private.calibration_rounds set phase='active' where id=rid;
  end if;
  return rid;
end $$;

create function public.calibration_rounds(p_project uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('dataset',d.name,'progress',
    (select jsonb_object_agg(reviewer, n) from (
      select reviewer, count(*) n from private.calibration_answers a
        where a.round_id=r.id group by reviewer
    ) counts)) order by r.created_at desc), '[]')
  from private.calibration_rounds r join public.datasets d on d.id=r.dataset_id
  where d.project_id=p_project and (private.has_role(p_project,'admin') or
    (r.phase <> 'draft' and private.has_role(p_project,'reviewer') and auth.uid()=any(r.participants)));
$$;

-- Before discussion even an admin can only fetch their own answers.
create function public.calibration_items(p_round uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(jsonb_agg((to_jsonb(i)-'round_id') || jsonb_build_object('answers',
    coalesce((select jsonb_object_agg(a.reviewer, jsonb_build_object(
      'annotations',a.annotations,'version',a.version))
      from private.calibration_answers a where a.round_id=r.id and a.sample_index=i.sample_index
      and case when r.phase='active' then a.reviewer=auth.uid()
        else a.reviewer=any(r.submitted) end), '{}')) order by i.sample_index), '[]')
  from private.calibration_rounds r join private.calibration_items i on i.round_id=r.id
  where r.id=p_round and private.dataset_access(r.dataset_id,'reviewer')
    and (auth.uid()=any(r.participants) or
      (r.phase in ('discussion','closed') and private.dataset_access(r.dataset_id,'admin')));
$$;

create function public.save_calibration(
  p_round uuid, p_index integer, p_annotations jsonb, p_version integer,
  p_decision boolean default false, p_note text default ''
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  r private.calibration_rounds;
  item private.calibration_items;
  project uuid;
  tags jsonb;
begin
  -- A submit or phase transition takes an exclusive lock on the same row.
  select * into r from private.calibration_rounds where id=p_round for share;
  if not found or not private.dataset_access(r.dataset_id,'reviewer') then raise exception 'not_allowed'; end if;
  if p_decision then
    if r.phase <> 'discussion' or not private.dataset_access(r.dataset_id,'admin') then
      raise exception 'not_allowed';
    end if;
  elsif r.phase <> 'active' or not auth.uid()=any(r.participants) or auth.uid()=any(r.submitted) then
    raise exception 'not_allowed';
  end if;
  select * into item from private.calibration_items where round_id=p_round and sample_index=p_index;
  if not found then raise exception 'invalid_sample'; end if;
  select project_id into project from public.datasets where id=r.dataset_id;
  -- Canonical order makes comparison independent of tag creation order and IDs.
  -- Preserve imported provenance for unchanged tags, even after reset or re-entry.
  select jsonb_agg(coalesce(original,tag) order by (tag->>'start')::integer) into tags
    from jsonb_array_elements(private.normalize_annotations(project,item.text,p_annotations,'[]')) tag
    left join jsonb_array_elements(item.original) original
      on original->'start'=tag->'start' and original->'end'=tag->'end' and original->'label'=tag->'label';
  tags := coalesce(tags,'[]');
  if p_decision then
    update private.calibration_items set decision=tags,note=btrim(p_note)
      where round_id=p_round and sample_index=p_index and decision is null;
  elsif p_version = 0 then
    insert into private.calibration_answers(round_id,sample_index,reviewer,annotations)
      values(p_round,p_index,auth.uid(),tags) on conflict do nothing;
  else
    update private.calibration_answers set annotations=tags,version=version+1
      where round_id=p_round and sample_index=p_index and reviewer=auth.uid() and version=p_version;
  end if;
  if not found then raise exception 'stale_version'; end if;
  return tags;
end $$;

create function public.advance_calibration(p_round uuid,p_action text)
returns void language plpgsql security definer set search_path = pg_catalog as $$
declare
  r private.calibration_rounds;
begin
  select * into r from private.calibration_rounds where id=p_round for update;
  if not found or not private.dataset_access(r.dataset_id,'reviewer') then raise exception 'not_allowed'; end if;
  if p_action='submit' and r.phase='active' and auth.uid()=any(r.participants) and not auth.uid()=any(r.submitted) then
    if (select count(*) from private.calibration_answers where round_id=r.id and reviewer=auth.uid()) <> r.size
      then raise exception 'Confirm every sample before submitting.'; end if;
    update private.calibration_rounds set submitted=array_append(submitted,auth.uid()) where id=r.id;
  elsif not private.dataset_access(r.dataset_id,'admin') then raise exception 'not_allowed';
  elsif p_action='discuss' and r.phase='active' then
    if cardinality(r.submitted)<2 then raise exception 'At least two submissions are required.'; end if;
    update private.calibration_rounds set phase='discussion' where id=r.id;
  elsif p_action='close' and r.phase='discussion' then
    if exists (
      select from private.calibration_items i join private.calibration_answers a using(round_id,sample_index)
      where i.round_id=r.id and i.decision is null and a.reviewer=any(r.submitted)
      group by i.sample_index having count(distinct private.training_row(i.text,i.language,a.annotations)) > 1
    ) then raise exception 'Resolve all disagreements first.'; end if;
    update private.calibration_rounds set phase='closed' where id=r.id;
  else raise exception 'Round changed. Refresh the workspace.';
  end if;
end $$;

revoke all on function public.configure_calibration(uuid,text,text,integer,text[],integer[],uuid[],boolean,uuid),
  public.calibration_rounds(uuid), public.calibration_items(uuid),
  public.save_calibration(uuid,integer,jsonb,integer,boolean,text), public.advance_calibration(uuid,text)
  from public, anon, authenticated;
grant execute on function public.configure_calibration(uuid,text,text,integer,text[],integer[],uuid[],boolean,uuid),
  public.calibration_rounds(uuid), public.calibration_items(uuid),
  public.save_calibration(uuid,integer,jsonb,integer,boolean,text), public.advance_calibration(uuid,text)
  to authenticated;
