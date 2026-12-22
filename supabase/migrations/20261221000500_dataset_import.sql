-- The uploader computes SHA-256 over the original bytes. Reopening an
-- identical file returns its durable checkpoint, including after completion.
create function public.begin_dataset_import(p_project_id uuid, p_name text, p_sha256 text, p_count integer)
returns public.import_runs language plpgsql security definer set search_path = pg_catalog
as $$
declare
  run public.import_runs;
  dataset uuid;
begin
  if not private.has_role(p_project_id, 'admin') then raise exception 'not_allowed'; end if;
  perform 1 from public.projects where id = p_project_id for update;
  select * into run from public.import_runs where project_id = p_project_id and file_sha256 = p_sha256;
  if found then
    if run.sample_count is distinct from p_count then raise exception 'sample_count_changed'; end if;
    return run;
  end if;
  if exists (select from public.datasets where project_id = p_project_id and name = btrim(p_name)) then
    raise exception 'dataset_name_taken';
  end if;
  insert into public.datasets(project_id, name) values (p_project_id, btrim(p_name)) returning id into dataset;
  insert into public.import_runs(dataset_id, project_id, file_sha256, sample_count, created_by)
    values (dataset, p_project_id, p_sha256, p_count, auth.uid()) returning * into run;
  return run;
end;
$$;
revoke all on function public.begin_dataset_import(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.begin_dataset_import(uuid, text, text, integer) to authenticated;

create function public.import_sample_batch(p_run_id uuid, p_sha256 text, p_offset integer, p_rows jsonb)
returns public.import_runs language plpgsql security definer set search_path = pg_catalog
as $$
declare
  run public.import_runs;
  n integer;
  prior_rows jsonb;
begin
  select * into run from public.import_runs where id = p_run_id for update;
  if not found or not private.has_role(run.project_id, 'admin') then raise exception 'not_allowed'; end if;
  if p_sha256 is distinct from run.file_sha256 then raise exception 'source_changed'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'invalid_batch'; end if;
  n := jsonb_array_length(p_rows);
  if n not between 1 and 500 or p_offset is null or p_offset < 0 or p_offset + n > run.sample_count then
    raise exception 'invalid_batch';
  end if;

  -- A retry after a lost response must match the immutable input, even
  -- when a reviewer has since changed or removed the sample.
  if p_offset + n <= run.next_index then
    select jsonb_agg(private.training_row(original_text, language, original_annotations) order by sample_index)
      into prior_rows from public.samples where dataset_id = run.dataset_id
      and sample_index >= p_offset and sample_index < p_offset + n;
    if prior_rows = p_rows then return run; end if;
    raise exception 'batch_content_changed';
  end if;
  if p_offset <> run.next_index then raise exception 'unexpected_offset: %', run.next_index; end if;
  if exists (select from jsonb_array_elements(p_rows) r where
     jsonb_typeof(r -> 'source_text') is distinct from 'string'
     or jsonb_typeof(r -> 'language') is distinct from 'string'
     or jsonb_typeof(r -> 'privacy_mask') is distinct from 'array'
     or r - array['source_text','language','privacy_mask'] <> '{}'::jsonb) then
    raise exception 'invalid_training_row';
  end if;

  with normalized as materialized (
    select p_offset + ord - 1 as idx, r ->> 'language' as lang, r ->> 'source_text' as source,
      private.normalize_annotations(run.project_id, r ->> 'source_text', r -> 'privacy_mask', null) as spans
    from jsonb_array_elements(p_rows) with ordinality as rows(r, ord)
  )
  insert into public.samples(dataset_id, sample_index, language, original_text, original_annotations, text, annotations)
    select run.dataset_id, idx, lang, source, spans, source, spans from normalized;

  update public.import_runs set next_index = next_index + n,
    completed_at = case when next_index + n = sample_count then now() end
    where id = p_run_id returning * into run;

  if run.completed_at is not null then
    insert into public.project_labels(project_id, label)
      select distinct run.project_id, a ->> 'label'
      from public.samples s cross join lateral jsonb_array_elements(s.annotations) a
      where s.dataset_id = run.dataset_id
      on conflict do nothing;
    update public.datasets set ready_at = now() where id = run.dataset_id;
    insert into public.audit_events(dataset_id, actor_id, action, changes)
      values (run.dataset_id, auth.uid(), 'imported', jsonb_build_object('run_id',run.id,'count',run.sample_count));
  end if;
  return run;
end;
$$;
revoke all on function public.import_sample_batch(uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.import_sample_batch(uuid, text, integer, jsonb) to authenticated;
