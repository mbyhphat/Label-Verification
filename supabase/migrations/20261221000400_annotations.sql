-- The file and browser use zero-based, half-open UTF-16 ranges.
create function private.utf16_length(p_text text)
returns integer language sql immutable strict set search_path = pg_catalog
as $$
  select length(p_text) + (select count(*)::integer from regexp_split_to_table(p_text, '') c
    where octet_length(c) = 4);
$$;
revoke all on function private.utf16_length(text) from public, anon, authenticated;

-- Import accepts only the four training fields. On edits the client can
-- reference an existing id, but cannot set authorship or timestamps.
create function private.normalize_annotations(
  p_project_id uuid, p_text text, p_input jsonb, p_previous jsonb
)
returns jsonb language plpgsql set search_path = pg_catalog
as $$
declare
  span jsonb;
  prior jsonb;
  result jsonb := '[]';
  seen uuid[] := '{}';
  span_id uuid;
  a integer;
  b integer;
  ranges int4range[] := '{}';
  label_name text;
  units integer[];
  first_char integer;
  past_char integer;
  provenance jsonb;
begin
  if p_text is null or btrim(p_text) = '' or jsonb_typeof(p_input) is distinct from 'array' then
    raise exception 'invalid_sample';
  end if;
  -- For BMP-only text the PostgreSQL character index already matches the editor.
  if octet_length(p_text) <> length(p_text) and p_text ~ '[^\u0001-\uFFFF]' then
    select array_prepend(0, array_agg(boundary order by n)) into units
    from (
      select n, sum(case when octet_length(ch) = 4 then 2 else 1 end) over (order by n)::integer boundary
      from regexp_split_to_table(p_text, '') with ordinality as chars(ch, n)
    ) offsets;
  end if;
  for span in select value from jsonb_array_elements(p_input)
  loop
    label_name := span ->> 'label';
    if jsonb_typeof(span) <> 'object' or jsonb_typeof(span -> 'label') is distinct from 'string'
       or label_name <> btrim(label_name) or length(label_name) not between 1 and 128
       or jsonb_typeof(span -> 'value') is distinct from 'string'
       or jsonb_typeof(span -> 'start') is distinct from 'number'
       or jsonb_typeof(span -> 'end') is distinct from 'number'
       or span ->> 'start' !~ '^[0-9]+$' or span ->> 'end' !~ '^[0-9]+$' then
      raise exception 'invalid_annotation';
    end if;
    a := (span ->> 'start')::integer;
    b := (span ->> 'end')::integer;
    if b <= a or int4range(a, b) && any(ranges) then raise exception 'overlap_or_invalid_range'; end if;
    ranges := array_append(ranges, int4range(a, b));
    if units is null then
      first_char := a + 1;
      past_char := b + 1;
    else
      first_char := array_position(units, a);
      past_char := array_position(units, b);
    end if;
    if first_char is null or past_char is null or past_char > length(p_text) + 1
       or substr(p_text, first_char, past_char - first_char) <> span ->> 'value' then
      raise exception 'annotation_text_mismatch';
    end if;

    if p_previous is null then
      if span - array['start','end','label','value'] <> '{}'::jsonb then raise exception 'unexpected_annotation_field'; end if;
      span_id := gen_random_uuid();
      provenance := jsonb_build_object('origin','import','tagged_by',null,'tagged_at',null);
    else
      if not exists (select from public.project_labels where project_id = p_project_id and label = label_name) then
        raise exception 'unknown_label: %', label_name;
      end if;
      prior := null;
      if span ? 'id' then
        span_id := (span ->> 'id')::uuid;
        select value into prior from jsonb_array_elements(p_previous) where value ->> 'id' = span_id::text;
        if prior is null or span_id = any(seen) then raise exception 'invalid_annotation_id'; end if;
        seen := array_append(seen, span_id);
      else
        span_id := gen_random_uuid();
      end if;
      if prior ->> 'label' = label_name and prior ->> 'value' = span ->> 'value' then
        provenance := prior - array['id','start','end','label','value'];
      else
        provenance := jsonb_build_object('origin','manual','tagged_by',auth.uid(),'tagged_at',now());
      end if;
    end if;
    result := result || (provenance || jsonb_build_object('id',span_id,'start',a,'end',b,'label',label_name,
      'value',span ->> 'value'));
  end loop;
  return result;
end;
$$;
revoke all on function private.normalize_annotations(uuid, text, jsonb, jsonb) from public, anon, authenticated;

create function private.training_row(p_text text, p_language text, p_annotations jsonb)
returns jsonb language sql immutable set search_path = pg_catalog
as $$
  select jsonb_build_object('source_text', p_text, 'language', p_language, 'privacy_mask',
    coalesce(jsonb_agg(jsonb_build_object('label', value -> 'label', 'value', value -> 'value',
      'start', value -> 'start', 'end', value -> 'end') order by ord), '[]'::jsonb))
  from jsonb_array_elements(p_annotations) with ordinality as spans(value, ord);
$$;
revoke all on function private.training_row(text, text, jsonb) from public, anon, authenticated;
