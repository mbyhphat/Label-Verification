-- Apply after 028. Only future writes are affected. Keep existing audit rows
-- and RPC return values intact, including extra admin RPCs on deployed databases.
create index if not exists audit_events_dataset_id_cursor_idx
on public.audit_events(dataset_id, id);

create or replace function private.review_common_prefix(a text, b text)
returns integer language plpgsql immutable strict
set search_path = pg_catalog
as $$
declare
  lo integer := 0;
  hi integer := least(length(a), length(b));
  mid integer;
begin
  while lo < hi loop
    mid := (lo + hi + 1) / 2;
    if left(a, mid) = left(b, mid) then lo := mid;
    else hi := mid - 1;
    end if;
  end loop;
  return lo;
end;
$$;

create or replace function private.compact_review_audit()
returns trigger language plpgsql
set search_path = pg_catalog
as $$
declare
  prior jsonb;
  current_sample jsonb;
  old_text text;
  new_text text;
  prefix integer;
  suffix integer;
  offsets integer[];
  removed jsonb;
  added jsonb;
  before_edit jsonb;
  after_edit jsonb;
begin
  if new.action in ('lock_acquired', 'lock_released') then
    return null;
  end if;

  if new.action in ('dataset_imported', 'dataset_entity_imported') then
    -- The manifest already lives on the dataset. Keep import counts and identity.
    new.after_state := (new.after_state - 'manifest') || jsonb_strip_nulls(jsonb_build_object(
      'source_key', new.after_state #> '{manifest,dataset,source_key}',
      'samples_sha256', new.after_state #> '{manifest,files,samples_sha256}'
    ));
    return new;
  end if;

  -- Edits without a review item used to pass the sample itself.
  prior := coalesce(new.before_state -> 'sample', new.before_state);
  current_sample := coalesce(new.after_state -> 'sample', new.after_state);
  if not coalesce(prior ? 'current_privacy_mask' and current_sample ? 'current_privacy_mask', false) then
    return new;
  end if;

  before_edit := jsonb_strip_nulls(jsonb_build_object(
    'version', prior -> 'version',
    'decision', new.before_state #> '{item,decision}',
    'reviewer_note', new.before_state #> '{item,reviewer_note}'
  ));
  after_edit := jsonb_strip_nulls(jsonb_build_object(
    'format', 'delta_v1',
    'sample_key', current_sample -> 'sample_key',
    'version', current_sample -> 'version',
    'entity_type', new.after_state #> '{item,entity_type}',
    'verdict', new.after_state #> '{item,verdict}',
    'decision', new.after_state #> '{item,decision}',
    'reviewer_note', new.after_state #> '{item,reviewer_note}'
  ));

  if prior -> 'current_privacy_mask' is distinct from current_sample -> 'current_privacy_mask' then
    -- Multiset difference keeps duplicate values with different positions distinct.
    with previous_spans as (
      select value from jsonb_array_elements(prior -> 'current_privacy_mask')
    ), current_spans as (
      select value from jsonb_array_elements(current_sample -> 'current_privacy_mask')
    ), deleted as (
      table previous_spans except all table current_spans
    ), inserted as (
      table current_spans except all table previous_spans
    )
    select (select jsonb_agg(value order by value -> 'start') from deleted),
           (select jsonb_agg(value order by value -> 'start') from inserted)
    into removed, added;
    if removed is not null then before_edit := before_edit || jsonb_build_object('removed', removed); end if;
    if added is not null then after_edit := after_edit || jsonb_build_object('added', added); end if;
  end if;

  old_text := prior ->> 'current_source_text';
  new_text := current_sample ->> 'current_source_text';
  if old_text <> new_text then
    prefix := private.review_common_prefix(old_text, new_text);
    old_text := substr(old_text, prefix + 1);
    new_text := substr(new_text, prefix + 1);
    suffix := private.review_common_prefix(reverse(old_text), reverse(new_text));
    -- The editor uses zero-based UTF-16 offsets.
    offsets := private.review_utf16_offsets(left(current_sample ->> 'current_source_text', prefix));
    before_edit := before_edit || jsonb_build_object(
      'start', offsets[prefix + 1], 'text', left(old_text, length(old_text) - suffix));
    after_edit := after_edit || jsonb_build_object(
      'start', offsets[prefix + 1], 'text', left(new_text, length(new_text) - suffix));
  end if;

  new.before_state := before_edit;
  new.after_state := after_edit;
  return new;
end;
$$;

drop trigger if exists compact_review_audit on public.audit_events;
create trigger compact_review_audit
before insert on public.audit_events
for each row when (new.action in (
  'lock_acquired', 'lock_released', 'decision_submitted', 'sample_text_mask_updated',
  'dataset_imported', 'dataset_entity_imported'
))
execute function private.compact_review_audit();

-- RLS applies to both read paths. Locking still uses the existing RPC and its
-- permission checks. Strip import-only payloads before crossing the network.
create or replace function public.review_sample_detail(
  p_sample_id uuid, p_acquire boolean, p_ttl_seconds integer default 120
)
returns jsonb language plpgsql security invoker
set search_path = public, pg_temp
as $$
declare
  bundle jsonb;
  sample jsonb;
  items jsonb;
begin
  if p_acquire then
    bundle := public.open_sample(p_sample_id, p_ttl_seconds);
    sample := bundle -> 'sample';
    select jsonb_agg(value - array['raw_audit', 'raw_export_span'] order by ord)
    into items from jsonb_array_elements(bundle -> 'items') with ordinality as t(value, ord);
  else
    select to_jsonb(s), (
      select jsonb_agg(to_jsonb(i) - array['raw_audit', 'raw_export_span'] order by i.audit_record_id, i.id)
      from public.review_items i where i.sample_row_id = s.id
    ) into sample, items
    from public.review_samples s where s.id = p_sample_id;
    if not found then raise exception 'sample_not_found'; end if;
  end if;
  return jsonb_build_object(
    'sample', sample - array['raw_output', 'original_source_text', 'original_privacy_mask'],
    'items', coalesce(items, '[]'::jsonb));
end;
$$;

-- One small result even if a dataset has more rows than the REST row cap.
create or replace function public.dataset_entity_types(p_dataset_id uuid)
returns text[] language sql stable security invoker
set search_path = public, pg_temp
as $$
  select array(
    select distinct entity_type from public.review_items
    where dataset_id = p_dataset_id order by entity_type
  );
$$;

revoke all on function public.review_sample_detail(uuid, boolean, integer) from public;
revoke all on function public.dataset_entity_types(uuid) from public;
grant execute on function public.review_sample_detail(uuid, boolean, integer) to authenticated;
grant execute on function public.dataset_entity_types(uuid) to authenticated;
notify pgrst, 'reload schema';
