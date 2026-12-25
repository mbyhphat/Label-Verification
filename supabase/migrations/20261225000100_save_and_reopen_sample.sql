-- Keep the row reserved for approval without a gap between saving and reopening.
create function public.save_and_reopen_sample(
  p_sample_id uuid, p_token uuid, p_version integer, p_text text, p_annotations jsonb
)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  dataset uuid;
begin
  select dataset_id into dataset from public.samples
    where id = p_sample_id and private.dataset_access(dataset_id, 'admin');
  if not found then raise exception 'not_allowed'; end if;
  perform public.save_sample(p_sample_id, p_token, p_version, p_text, p_annotations);
  return public.open_sample(dataset, p_sample_id);
end;
$$;
revoke all on function public.save_and_reopen_sample(uuid, uuid, integer, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_and_reopen_sample(uuid, uuid, integer, text, jsonb) to authenticated;
