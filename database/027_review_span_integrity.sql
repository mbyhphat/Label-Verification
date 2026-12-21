-- Apply after the review RPCs. Both submit_review_decision and
-- update_review_sample_mask write the sample inside their transaction.
alter table public.review_items
  add column if not exists needs_reanchor boolean not null default false;

-- JS ranges count UTF-16 code units. Map PostgreSQL character boundaries
-- to JS offsets once per text, including the boundary before character 1.
create or replace function private.review_utf16_offsets(p_text text)
returns integer[]
language sql immutable strict
set search_path = pg_catalog
as $$
  select array_prepend(0, array_agg(units order by n))
  from (
    select n, sum(case when ascii(ch) > 65535 then 2 else 1 end)
      over (order by n)::integer as units
    from regexp_split_to_table(p_text, '') with ordinality as chars(ch, n)
    where ch <> ''
  ) boundaries;
$$;

create or replace function private.check_review_sample_edit()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
declare
  offsets integer[] := private.review_utf16_offsets(new.current_source_text);
  old_offsets integer[];
  span jsonb;
  first_char integer;
  past_char integer;
  previous_end integer := 0;
  item record;
  delta integer;
  char_delta integer;
  unchanged_left boolean;
  unchanged_right boolean;
  shift_by integer;
  ambiguous boolean;
begin
  if jsonb_typeof(new.current_privacy_mask) is distinct from 'array' then
    raise exception 'invalid_privacy_mask';
  end if;

  for span in
    select value from jsonb_array_elements(new.current_privacy_mask)
    order by (value ->> 'start')::numeric
  loop
    if jsonb_typeof(span -> 'start') is distinct from 'number'
       or jsonb_typeof(span -> 'end') is distinct from 'number'
       or jsonb_typeof(span -> 'value') is distinct from 'string'
       or jsonb_typeof(span -> 'label') is distinct from 'string'
       or btrim(span ->> 'label') = '' then
      raise exception 'invalid_privacy_mask';
    end if;
    first_char := array_position(offsets, (span ->> 'start')::integer);
    past_char := array_position(offsets, (span ->> 'end')::integer);
    if first_char is null or past_char is null or past_char <= first_char
       or first_char < previous_end
       or substr(new.current_source_text, first_char, past_char - first_char) <> span ->> 'value' then
      raise exception 'invalid_privacy_mask';
    end if;
    previous_end := past_char;
  end loop;

  if old.current_source_text = new.current_source_text then
    return new;
  end if;

  old_offsets := private.review_utf16_offsets(old.current_source_text);
  delta := offsets[cardinality(offsets)] - old_offsets[cardinality(old_offsets)];
  char_delta := cardinality(offsets) - cardinality(old_offsets);

  -- Only move a pending target when its entire prefix or suffix is unchanged.
  -- If both shifts are plausible, leave the original evidence for manual review.
  for item in
    select id, start_offset, end_offset, value
    from public.review_items
    where sample_row_id = new.id and status = 'pending' and not needs_reanchor
    for update
  loop
    first_char := array_position(old_offsets, item.start_offset);
    past_char := array_position(old_offsets, item.end_offset);
    if item.start_offset is null and item.end_offset is null and item.value <> '' then
      first_char := nullif(strpos(old.current_source_text, item.value), 0);
      if strpos(substr(old.current_source_text, first_char + 1), item.value) > 0 then
        first_char := null;
      end if;
      past_char := first_char + length(item.value);
    end if;

    ambiguous := first_char is null or past_char is null or past_char <= first_char;
    shift_by := 0;
    if not ambiguous then
      unchanged_left := left(old.current_source_text, past_char - 1)
                         = left(new.current_source_text, past_char - 1);
      unchanged_right := substr(old.current_source_text, first_char)
                          = right(new.current_source_text, cardinality(old_offsets) - first_char);
      ambiguous := substr(old.current_source_text, first_char, past_char - first_char) <> item.value
                   or not (unchanged_left or unchanged_right)
                   or (unchanged_left and unchanged_right and delta <> 0);
      -- Deleting one of two identical fragments can make both original
      -- ranges point at the same surviving text (e.g. 'An va An' -> 'An').
      if char_delta < 0 then
        if unchanged_left then
          ambiguous := ambiguous or substr(new.current_source_text, first_char)
            = right(old.current_source_text, cardinality(offsets) - first_char);
        elsif unchanged_right then
          ambiguous := ambiguous or left(new.current_source_text, past_char + char_delta - 1)
            = left(old.current_source_text, past_char + char_delta - 1);
        end if;
      end if;
      if unchanged_right then shift_by := delta; end if;
    end if;

    if ambiguous or shift_by <> 0 or item.start_offset is null then
      update public.review_items
      set start_offset = case when ambiguous then start_offset else old_offsets[first_char] + shift_by end,
          end_offset = case when ambiguous then end_offset else old_offsets[past_char] + shift_by end,
          needs_reanchor = ambiguous,
          version = version + 1,
          updated_at = now()
      where id = item.id;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists check_review_sample_edit on public.review_samples;
create trigger check_review_sample_edit
before update of current_source_text, current_privacy_mask on public.review_samples
for each row
when (old.current_source_text is distinct from new.current_source_text
   or old.current_privacy_mask is distinct from new.current_privacy_mask)
execute function private.check_review_sample_edit();
