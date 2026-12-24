alter table private.calibration_rounds add column blind boolean not null default false;

drop function public.create_calibration_rounds_by_id(uuid,text,text,uuid[],uuid[],boolean);
drop function public.configure_calibration(uuid,text,text,integer,text[],integer[],uuid[],boolean,uuid);

create function public.configure_calibration(
  p_dataset uuid, p_name text, p_instructions text, p_size integer, p_labels text[],
  p_indices integer[], p_members uuid[], p_start boolean, p_round uuid default null,
  p_blind boolean default null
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
    insert into private.calibration_rounds(dataset_id,name,instructions,phase,size,labels,indices,participants,blind)
      values (p_dataset,btrim(p_name),p_instructions,'draft',p_size,p_labels,p_indices,p_members,coalesce(p_blind,false))
      returning id into rid;
  else
    update private.calibration_rounds r set dataset_id=p_dataset, name=btrim(p_name),
      instructions=p_instructions, size=p_size, labels=p_labels, indices=p_indices, participants=p_members,
      blind=coalesce(p_blind,r.blind)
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

create function public.create_calibration_rounds_by_id(
  p_dataset uuid, p_name text, p_instructions text, p_sample_ids uuid[], p_members uuid[], p_start boolean,
  p_members_2 uuid[] default null, p_members_3 uuid[] default null,
  p_blind boolean[] default '{false,false,false}'
) returns void language plpgsql security invoker set search_path = pg_catalog as $$
declare
  indices integer[];
  matched integer;
begin
  if not private.dataset_access(p_dataset, 'admin') then raise exception 'not_allowed'; end if;
  if p_name is null or length(btrim(p_name)) not between 1 and 150 then
    raise exception 'Enter a round name of up to 150 characters.';
  end if;
  if cardinality(p_sample_ids) is distinct from 300 then raise exception 'Choose exactly 300 sample IDs.'; end if;

  select array_agg(s.sample_index order by entry.pos), count(distinct s.id)
    into indices, matched
    from unnest(p_sample_ids) with ordinality as entry(id, pos)
    join public.samples s on s.id = entry.id and s.dataset_id = p_dataset;
  if matched <> 300 then raise exception 'Choose 300 distinct, available samples from this dataset.'; end if;

  -- Existing callers supplied one shared list. New callers supply all three.
  if (p_members_2 is null) <> (p_members_3 is null) or array_length(p_blind,1) is distinct from 3
    or array_ndims(p_blind) <> 1 or array_position(p_blind,null) is not null then
    raise exception 'Check the settings for all three rounds.';
  end if;
  for i in 1..3 loop
    perform public.configure_calibration(p_dataset, btrim(p_name) || ' · Round ' || i, p_instructions,
      100, '{}', indices[(i-1)*100+1:i*100],
      case i when 2 then coalesce(p_members_2,p_members) when 3 then coalesce(p_members_3,p_members) else p_members end,
      p_start, p_blind => p_blind[i]);
  end loop;
end $$;

revoke all on function public.configure_calibration(uuid,text,text,integer,text[],integer[],uuid[],boolean,uuid,boolean),
  public.create_calibration_rounds_by_id(uuid,text,text,uuid[],uuid[],boolean,uuid[],uuid[],boolean[]) from public, anon, authenticated;
grant execute on function public.configure_calibration(uuid,text,text,integer,text[],integer[],uuid[],boolean,uuid,boolean),
  public.create_calibration_rounds_by_id(uuid,text,text,uuid[],uuid[],boolean,uuid[],uuid[],boolean[]) to authenticated;

create or replace function public.calibration_rounds(p_project uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(jsonb_agg(to_jsonb(r) || jsonb_build_object('dataset',d.name,
    'labels', case when r.blind and r.phase='active' then '{}'::text[] else r.labels end, 'progress',
    (select jsonb_object_agg(reviewer, n) from (
      select reviewer, count(*) n from private.calibration_answers a
        where a.round_id=r.id group by reviewer
    ) counts)) order by r.created_at desc), '[]')
  from private.calibration_rounds r join public.datasets d on d.id=r.dataset_id
  where d.project_id=p_project and (private.has_role(p_project,'admin') or
    (r.phase <> 'draft' and private.has_role(p_project,'reviewer') and auth.uid()=any(r.participants)));
$$;

-- Before discussion even an admin can only fetch their own answers.
create or replace function public.calibration_items(p_round uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(jsonb_agg((to_jsonb(i)-'round_id') || jsonb_build_object(
    'original', case when r.blind and r.phase='active' then '[]'::jsonb else i.original end,
    'answers',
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

create or replace function public.save_calibration(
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
  if p_decision is null then raise exception 'not_allowed'; end if;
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
  -- Blind answers must not reveal which submitted spans match imported tags.
  select jsonb_agg(coalesce(original,tag) order by (tag->>'start')::integer) into tags
    from jsonb_array_elements(private.normalize_annotations(project,item.text,p_annotations,'[]')) tag
    left join jsonb_array_elements(case when r.blind and not p_decision then '[]'::jsonb else item.original end) original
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
