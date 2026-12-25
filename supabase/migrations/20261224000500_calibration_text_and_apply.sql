-- Null text means the unchanged round snapshot, including pre-migration submissions.
alter table private.calibration_answers add column edited_text text;
alter table private.calibration_items
  add column decision_text text,
  add column applied_version integer,
  add column applied_by uuid,
  add column applied_at timestamptz;

-- Before discussion even an admin can only fetch their own answers.
create or replace function public.calibration_items(p_round uuid)
returns jsonb language sql stable security definer set search_path = pg_catalog as $$
  select coalesce(jsonb_agg((to_jsonb(i)-'round_id') || jsonb_build_object(
    'original', case when r.blind and r.phase='active' then '[]'::jsonb else i.original end,
    'current_sample', case when i.decision is not null and i.applied_version is null
        and r.phase in ('discussion','closed') and private.dataset_access(r.dataset_id,'admin')
      then (select jsonb_build_object('version',s.version,'text',s.text,'annotations',s.annotations)
        from public.samples s where s.dataset_id=r.dataset_id and s.sample_index=i.sample_index
          and s.deleted_at is null) end,
    'answers',
    coalesce((select jsonb_object_agg(a.reviewer, jsonb_build_object(
      'edited_text',a.edited_text,'annotations',a.annotations,'version',a.version))
      from private.calibration_answers a where a.round_id=r.id and a.sample_index=i.sample_index
      and case when r.phase='active' then a.reviewer=auth.uid()
        else a.reviewer=any(r.submitted) end), '{}')) order by i.sample_index), '[]')
  from private.calibration_rounds r join private.calibration_items i on i.round_id=r.id
  where r.id=p_round and private.dataset_access(r.dataset_id,'reviewer')
    and (auth.uid()=any(r.participants) or
      (r.phase in ('discussion','closed') and private.dataset_access(r.dataset_id,'admin')));
$$;

drop function public.save_calibration(uuid,integer,jsonb,integer,boolean,text);
create function public.save_calibration(
  p_round uuid, p_index integer, p_annotations jsonb, p_version integer,
  p_decision boolean default false, p_note text default '', p_text text default null
) returns jsonb language plpgsql security definer set search_path = pg_catalog as $$
declare
  r private.calibration_rounds;
  item private.calibration_items;
  project uuid;
  tags jsonb;
  edited text;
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
  edited := nullif(p_text,item.text);
  -- Canonical order makes comparison independent of tag creation order and IDs.
  -- Blind answers must not reveal which submitted spans match imported tags.
  select jsonb_agg(coalesce(original,tag) order by (tag->>'start')::integer) into tags
    from jsonb_array_elements(private.normalize_annotations(project,coalesce(edited,item.text),p_annotations,'[]')) tag
    left join jsonb_array_elements(case when r.blind and not p_decision then '[]'::jsonb else item.original end) original
      on original->'start'=tag->'start' and original->'end'=tag->'end' and original->'label'=tag->'label'
      and original->'value'=tag->'value';
  tags := coalesce(tags,'[]');
  if p_decision then
    update private.calibration_items set decision=tags,decision_text=edited,note=btrim(p_note)
      where round_id=p_round and sample_index=p_index and decision is null;
  elsif p_version = 0 then
    insert into private.calibration_answers(round_id,sample_index,reviewer,annotations,edited_text)
      values(p_round,p_index,auth.uid(),tags,edited) on conflict do nothing;
  else
    update private.calibration_answers set annotations=tags,edited_text=edited,version=version+1
      where round_id=p_round and sample_index=p_index and reviewer=auth.uid() and version=p_version;
  end if;
  if not found then raise exception 'stale_version'; end if;
  return tags;
end $$;

create or replace function public.advance_calibration(p_round uuid,p_action text)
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
      group by i.sample_index having count(distinct private.training_row(coalesce(a.edited_text,i.text),i.language,a.annotations)) > 1
    ) then raise exception 'Resolve all disagreements first.'; end if;
    update private.calibration_rounds set phase='closed' where id=r.id;
  else raise exception 'Round changed. Refresh the workspace.';
  end if;
end $$;

-- Apply only a saved decision, once, against the dataset version previewed by the admin.
create function public.apply_calibration_decision(p_round uuid, p_index integer, p_version integer)
returns integer language plpgsql security definer set search_path = pg_catalog as $$
declare
  r private.calibration_rounds;
  item private.calibration_items;
  target public.samples;
  session jsonb;
  tags jsonb;
  saved_version integer;
begin
  select * into r from private.calibration_rounds where id=p_round for share;
  if not found or r.phase not in ('discussion','closed') or not private.dataset_access(r.dataset_id,'admin')
    then raise exception 'not_allowed'; end if;
  select * into item from private.calibration_items where round_id=p_round and sample_index=p_index for update;
  if not found or item.decision is null or item.applied_version is not null then raise exception 'invalid_sample_action'; end if;
  select * into target from public.samples where dataset_id=r.dataset_id and sample_index=p_index
    and deleted_at is null for update;
  if not found then raise exception 'sample_unavailable'; end if;
  if target.version is distinct from p_version then raise exception 'stale_version'; end if;
  if target.approved_at is not null then raise exception 'sample_approved'; end if;
  if target.locked_until > clock_timestamp() then raise exception 'sample_busy'; end if;

  -- Reuse review validation, provenance and audit history. Only retain IDs of unchanged live spans.
  session := public.open_sample(r.dataset_id,target.id);
  select coalesce(jsonb_agg(tag || case when prior is null then '{}'::jsonb
    else jsonb_build_object('id',prior->'id') end order by (tag->>'start')::integer),'[]') into tags
  from jsonb_array_elements(private.training_row(coalesce(item.decision_text,item.text),
    item.language,item.decision)->'privacy_mask') tag
  left join jsonb_array_elements(target.annotations) prior on prior @> tag;
  saved_version := (public.save_sample(target.id,(session->>'lock_token')::uuid,p_version,
    coalesce(item.decision_text,item.text),tags)->>'version')::integer;
  update private.calibration_items set applied_version=saved_version,applied_by=auth.uid(),applied_at=now()
    where round_id=p_round and sample_index=p_index;
  return saved_version;
end $$;

revoke all on function public.save_calibration(uuid,integer,jsonb,integer,boolean,text,text),
  public.apply_calibration_decision(uuid,integer,integer) from public, anon, authenticated;
grant execute on function public.save_calibration(uuid,integer,jsonb,integer,boolean,text,text),
  public.apply_calibration_decision(uuid,integer,integer) to authenticated;
