create function private.common_prefix(a text, b text)
returns integer language plpgsql immutable strict set search_path = pg_catalog
as $$
declare
  lo integer := 0;
  hi integer := least(length(a), length(b));
  mid integer;
begin
  while lo < hi loop
    mid := (lo + hi + 1) / 2;
    if left(a, mid) = left(b, mid) then lo := mid; else hi := mid - 1; end if;
  end loop;
  return lo;
end;
$$;
revoke all on function private.common_prefix(text, text) from public, anon, authenticated;

-- A single changed interval plus span deltas. Never log a lock heartbeat.
create function private.record_sample_change()
returns trigger language plpgsql set search_path = pg_catalog
as $$
declare
  changes jsonb := jsonb_build_object('version', new.version,
    'from_status', old.review_status, 'to_status', new.review_status);
  event_name text;
  prefix integer;
  suffix integer;
  before_text text;
  after_text text;
begin
  event_name := case
    when new.deleted_at is not null then 'deleted'
    when new.approved_at is not null then 'approved'
    when old.approved_at is not null then 'unlocked'
    when new.review_status = 'draft' then 'draft_saved'
    else 'completed' end;
  if old.text <> new.text then
    prefix := private.common_prefix(old.text, new.text);
    before_text := substr(old.text, prefix + 1);
    after_text := substr(new.text, prefix + 1);
    suffix := private.common_prefix(reverse(before_text), reverse(after_text));
    changes := changes || jsonb_build_object(
      'start', private.utf16_length(left(old.text, prefix)),
      'removed_text', left(before_text, length(before_text) - suffix),
      'added_text', left(after_text, length(after_text) - suffix));
  end if;
  if old.annotations <> new.annotations then
    changes := changes || jsonb_build_object(
      'removed', (select coalesce(jsonb_agg(a), '[]') from jsonb_array_elements(old.annotations) a
                  where not new.annotations @> jsonb_build_array(a)),
      'added', (select coalesce(jsonb_agg(a), '[]') from jsonb_array_elements(new.annotations) a
                where not old.annotations @> jsonb_build_array(a)));
  end if;
  insert into public.audit_events(dataset_id, sample_id, actor_id, action, changes)
  values (new.dataset_id, new.id, auth.uid(), event_name, changes);
  return new;
end;
$$;
revoke all on function private.record_sample_change() from public, anon, authenticated;

create trigger sample_history after update of version on public.samples
  for each row when (old.version <> new.version) execute function private.record_sample_change();
