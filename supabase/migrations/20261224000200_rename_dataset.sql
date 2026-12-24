create function public.rename_dataset(p_dataset_id uuid, p_name text)
returns void language plpgsql security definer set search_path = pg_catalog
as $$
declare
  new_name text := regexp_replace(p_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
begin
  if new_name is null or new_name = '' then raise exception 'invalid_dataset_name'; end if;
  -- Authorize against the project so an incomplete import can also be renamed.
  update public.datasets set name = new_name
    where id = p_dataset_id and private.has_role(project_id, 'admin');
  if not found then raise exception 'not_allowed'; end if;
exception when unique_violation then
  raise exception 'dataset_name_taken';
end;
$$;
revoke all on function public.rename_dataset(uuid, text) from public, anon, authenticated;
grant execute on function public.rename_dataset(uuid, text) to authenticated;
