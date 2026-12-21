-- Apply after 027. Only open_sample acquires a lock in the review UI.
-- A delayed heartbeat must never take an unlocked or expired sample.
create or replace function public.renew_sample_lock(
  p_sample_id uuid,
  p_expected_version integer,
  p_ttl_seconds integer default 120
)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user uuid := auth.uid();
  v_until timestamptz;
begin
  if v_user is null then
    raise exception 'not_authenticated';
  end if;

  update public.review_samples s
  set locked_until = clock_timestamp() + make_interval(secs => least(greatest(p_ttl_seconds, 30), 300))
  from public.datasets d
  where s.id = p_sample_id
    and d.id = s.dataset_id
    and private.can_edit_project(d.project_id)
    and s.version = p_expected_version
    and s.locked_by = v_user
    and s.locked_until > clock_timestamp()
  returning s.locked_until into v_until;

  if not found then
    raise exception 'lock_conflict_or_stale_version';
  end if;
  return v_until;
end;
$$;

revoke all on function public.renew_sample_lock(uuid, integer, integer) from public;
grant execute on function public.renew_sample_lock(uuid, integer, integer) to authenticated;

-- Keep the search and cursor contract from 024, filtering before counts and LIMIT.
create or replace function public.count_review_items_filtered(p_request jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_dataset_id uuid;
  v_entity_type text;
  v_verdict text;
  v_search text;
begin
  if p_request is null then
    raise exception 'missing_request';
  end if;

  v_dataset_id := nullif(p_request ->> 'dataset_id', '')::uuid;
  v_entity_type := nullif(trim(coalesce(p_request ->> 'entity_type', '')), '');
  v_verdict := nullif(trim(coalesce(p_request ->> 'verdict', '')), '');
  v_search := lower(nullif(trim(coalesce(p_request ->> 'search', '')), ''));

  if v_dataset_id is null then
    raise exception 'missing_dataset_id';
  end if;

  if v_verdict = 'ALL' then
    v_verdict := null;
  end if;

  if v_verdict is not null and v_verdict not in ('CORRECT', 'WRONG_LABEL', 'UNREALISTIC_VALUE') then
    raise exception 'invalid_verdict';
  end if;

  return (
    with scoped as (
      select
        ri.entity_type,
        ri.status,
        ri.verdict,
        ri.value,
        ri.reason,
        ri.suggested_label,
        ri.sample_key,
        rs.current_source_text
      from public.review_items ri
      join public.datasets d on d.id = ri.dataset_id
      join public.review_samples rs
        on rs.id = ri.sample_row_id
       and rs.dataset_id = ri.dataset_id
      where ri.dataset_id = v_dataset_id
        and ri.status = 'pending'
        and ri.decision is null
        and private.is_project_member(d.project_id)
    ),
    entity_types as (
      select coalesce(array_agg(distinct entity_type order by entity_type), '{}'::text[]) as rows
      from scoped
    ),
    filtered as (
      select *
      from scoped
      where (v_entity_type is null or entity_type = v_entity_type)
        and (v_verdict is null or verdict = v_verdict)
        and (
          v_search is null
          or lower(
            coalesce(value, '') || ' ' ||
            coalesce(reason, '') || ' ' ||
            coalesce(suggested_label, '') || ' ' ||
            coalesce(entity_type, '') || ' ' ||
            coalesce(sample_key, '')
          ) like '%' || v_search || '%'
          or lower(coalesce(current_source_text, '')) like '%' || v_search || '%'
        )
    )
    select jsonb_build_object(
      'filtered_total', count(*),
      'total', count(*),
      'pending', count(*) filter (where status = 'pending'),
      'completed', count(*) filter (where status = 'completed'),
      'skipped', count(*) filter (where status = 'skipped'),
      'correct', count(*) filter (where verdict = 'CORRECT'),
      'wrong_label', count(*) filter (where verdict = 'WRONG_LABEL'),
      'unrealistic_value', count(*) filter (where verdict = 'UNREALISTIC_VALUE'),
      'entity_types', coalesce(to_jsonb((select rows from entity_types)), '[]'::jsonb)
    )
    from filtered
  );
end;
$$;

grant execute on function public.count_review_items_filtered(jsonb) to authenticated;

create or replace function public.list_review_items_page_v2(p_request jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_dataset_id uuid;
  v_limit int;
  v_after jsonb;
  v_entity_type text;
  v_verdict text;
  v_search text;
begin
  if p_request is null then
    raise exception 'missing_request';
  end if;

  v_dataset_id := nullif(p_request ->> 'dataset_id', '')::uuid;
  v_limit := least(greatest(coalesce(nullif(p_request ->> 'limit', '')::int, 250), 1), 1000);
  v_after := case
    when p_request ? 'after' and jsonb_typeof(p_request -> 'after') <> 'null'
    then p_request -> 'after'
    else null::jsonb
  end;
  v_entity_type := nullif(trim(coalesce(p_request ->> 'entity_type', '')), '');
  v_verdict := nullif(trim(coalesce(p_request ->> 'verdict', '')), '');
  v_search := lower(nullif(trim(coalesce(p_request ->> 'search', '')), ''));

  if v_dataset_id is null then
    raise exception 'missing_dataset_id';
  end if;

  if v_verdict = 'ALL' then
    v_verdict := null;
  end if;

  if v_verdict is not null and v_verdict not in ('CORRECT', 'WRONG_LABEL', 'UNREALISTIC_VALUE') then
    raise exception 'invalid_verdict';
  end if;

  return (
    with page_rows as (
      select
        ri.id,
        ri.dataset_id,
        ri.sample_row_id,
        ri.sample_key,
        ri.entity_type,
        ri.audit_record_id,
        ri.value,
        ri.start_offset,
        ri.end_offset,
        ri.verdict,
        ri.reason,
        ri.suggested_label,
        ri.replacement_value,
        ri.status,
        ri.needs_reanchor,
        ri.decision,
        ri.reviewer_note,
        ri.decided_by,
        ri.decided_at,
        ri.version,
        ri.updated_at,
        ri.created_at
      from public.review_items ri
      join public.datasets d on d.id = ri.dataset_id
      join public.review_samples rs
        on rs.id = ri.sample_row_id
       and rs.dataset_id = ri.dataset_id
      where ri.dataset_id = v_dataset_id
        and ri.status = 'pending'
        and ri.decision is null
        and private.is_project_member(d.project_id)
        and (v_entity_type is null or ri.entity_type = v_entity_type)
        and (v_verdict is null or ri.verdict = v_verdict)
        and (
          v_search is null
          or lower(
            coalesce(ri.value, '') || ' ' ||
            coalesce(ri.reason, '') || ' ' ||
            coalesce(ri.suggested_label, '') || ' ' ||
            coalesce(ri.entity_type, '') || ' ' ||
            coalesce(ri.sample_key, '')
          ) like '%' || v_search || '%'
          or lower(coalesce(rs.current_source_text, '')) like '%' || v_search || '%'
        )
        and (
          v_after is null
          or (
            ri.status::text < (v_after ->> 'status')
            or (
              ri.status::text = (v_after ->> 'status')
              and ri.entity_type > (v_after ->> 'entity_type')
            )
            or (
              ri.status::text = (v_after ->> 'status')
              and ri.entity_type = (v_after ->> 'entity_type')
              and ri.sample_key > (v_after ->> 'sample_key')
            )
            or (
              ri.status::text = (v_after ->> 'status')
              and ri.entity_type = (v_after ->> 'entity_type')
              and ri.sample_key = (v_after ->> 'sample_key')
              and (
                case
                  when jsonb_typeof(v_after -> 'audit_record_id') = 'null' then (
                    ri.audit_record_id is null
                    and ri.id > (v_after ->> 'id')::uuid
                  )
                  else (
                    (
                      ri.audit_record_id is not null
                      and ri.audit_record_id > ((v_after ->> 'audit_record_id')::integer)
                    )
                    or ri.audit_record_id is null
                    or (
                      ri.audit_record_id is not null
                      and ri.audit_record_id = ((v_after ->> 'audit_record_id')::integer)
                      and ri.id > (v_after ->> 'id')::uuid
                    )
                  )
                end
              )
            )
          )
        )
      order by
        ri.status desc,
        ri.entity_type asc,
        ri.sample_key asc,
        ri.audit_record_id asc nulls last,
        ri.id asc
      limit (v_limit + 1)
    ),
    numbered as (
      select
        row_number() over (
          order by
            status desc,
            entity_type asc,
            sample_key asc,
            audit_record_id asc nulls last,
            id asc
        ) as page_row_number,
        page_rows.*
      from page_rows
    ),
    limited as (
      select *
      from numbered
      where page_row_number <= v_limit
    ),
    last_row as (
      select *
      from limited
      order by page_row_number desc
      limit 1
    )
    select jsonb_build_object(
      'items',
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', id,
              'dataset_id', dataset_id,
              'sample_row_id', sample_row_id,
              'sample_key', sample_key,
              'entity_type', entity_type,
              'audit_record_id', audit_record_id,
              'value', value,
              'start_offset', start_offset,
              'end_offset', end_offset,
              'verdict', verdict,
              'reason', reason,
              'suggested_label', suggested_label,
              'replacement_value', replacement_value,
              'status', status,
              'needs_reanchor', needs_reanchor,
              'decision', decision,
              'reviewer_note', reviewer_note,
              'decided_by', decided_by,
              'decided_at', decided_at,
              'version', version,
              'updated_at', updated_at,
              'created_at', created_at
            )
            order by page_row_number
          )
          from limited
        ),
        '[]'::jsonb
      ),
      'has_more',
      exists (select 1 from numbered where page_row_number > v_limit),
      'next_after',
      case
        when exists (select 1 from numbered where page_row_number > v_limit) then (
          select jsonb_build_object(
            'status', status::text,
            'entity_type', entity_type,
            'sample_key', sample_key,
            'audit_record_id', to_jsonb(audit_record_id),
            'id', id::text
          )
          from last_row
        )
        else null::jsonb
      end
    )
  );
end;
$$;

grant execute on function public.list_review_items_page_v2(jsonb) to authenticated;

notify pgrst, 'reload schema';
