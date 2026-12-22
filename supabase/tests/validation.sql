-- Invalid imports and edits must roll back without moving the checkpoint.
begin;
do $test$
declare
  actor uuid := gen_random_uuid();
  project uuid;
  run public.import_runs;
  checksum text := repeat('0',64);
  item jsonb;
  sid uuid;
  token uuid;
  old_token uuid;
  span jsonb := '{"label":"NAME","start":3,"end":5,"value":"An"}';
  invalid jsonb;
begin
  insert into auth.users(id) values (actor);
  project := private.bootstrap_project(actor,'Validation');
  perform set_config('request.jwt.claim.sub',actor::text,true);
  set local role authenticated;
  run := public.begin_dataset_import(project,'test',checksum,2);
  begin
    perform public.import_sample_batch(run.id, checksum, 0, '[
      {"language":"vi","source_text":"An","privacy_mask":[]},
      {"language":"vi","source_text":"An","privacy_mask":[{"label":"X","value":"A","start":0,"end":2}]}
    ]');
    raise exception 'bad value imported';
  exception when raise_exception then assert sqlerrm = 'annotation_text_mismatch'; end;
  assert (public.begin_dataset_import(project,'test',checksum,2)).next_index = 0;
  perform public.import_sample_batch(run.id, checksum, 0, '[
    {"language":"vi","source_text":"🌿 An","privacy_mask":[]},
    {"language":"vi","source_text":"An","privacy_mask":[{"label":"NAME","value":"An","start":0,"end":2}]}
  ]');
  item := public.open_sample(run.dataset_id);
  sid := (item ->> 'id')::uuid;
  old_token := (item ->> 'lock_token')::uuid;
  reset role;
  update public.samples set locked_until = now() - interval '1 minute' where id = sid;
  set local role authenticated;
  begin
    perform public.renew_sample_lock(sid, old_token);
    raise exception 'expired lock renewed';
  exception when raise_exception then assert sqlerrm = 'lock_required'; end;
  token := (public.open_sample(run.dataset_id,sid) ->> 'lock_token')::uuid;
  perform public.release_sample_lock(sid,old_token);
  begin
    perform public.save_sample(sid,old_token,1,'🌿 An','[]','completed');
    raise exception 'stale session saved';
  exception when raise_exception then assert sqlerrm = 'lock_required'; end;
  foreach invalid in array array[
    jsonb_build_array(span,span), jsonb_build_array(span || '{"start":1}'::jsonb),
    jsonb_build_array(span || '{"label":"UNKNOWN"}'::jsonb),
    jsonb_build_array(span || '{"end":5.4}'::jsonb),
    jsonb_build_array(span || jsonb_build_object('id',gen_random_uuid()))
  ] loop
    begin
      perform public.save_sample(sid,token,1,'🌿 An',invalid,'completed');
      raise exception 'invalid span accepted';
    exception when raise_exception then
      assert sqlerrm in ('overlap_or_invalid_range','annotation_text_mismatch','unknown_label: UNKNOWN',
                         'invalid_annotation','invalid_annotation_id'), sqlerrm;
    end;
  end loop;
  item := public.save_sample(sid,token,1,'🌿 An',
    jsonb_build_array(span || '{"origin":"import","tagged_by":"someone else"}'::jsonb),'completed');
  assert item #>> '{annotations,0,origin}' = 'manual';
  assert item #>> '{annotations,0,tagged_by}' = actor::text;
  assert (select count(*) from public.audit_events where sample_id = sid) = 1;
  reset role;
end;
$test$;
rollback;
