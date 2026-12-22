-- The editor already owns a lease. Release only that lease, in the same
-- transaction as the admin action so another session cannot claim the row.
create function public.manage_open_sample(p_sample_id uuid, p_token uuid, p_version integer, p_action text)
returns integer language plpgsql security definer set search_path = pg_catalog
as $$
begin
  perform 1 from public.samples
    where id = p_sample_id and deleted_at is null and private.dataset_access(dataset_id, 'admin')
      and locked_by = auth.uid() and lock_token = p_token and locked_until > clock_timestamp()
    for update;
  if not found then raise exception 'lock_required'; end if;
  perform public.release_sample_lock(p_sample_id, p_token);
  return public.manage_sample(p_sample_id, p_version, p_action);
end;
$$;
revoke all on function public.manage_open_sample(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.manage_open_sample(uuid, uuid, integer, text) to authenticated;

-- Count each currently completed sample once, on its latest completion date.
create function public.daily_completions(p_dataset_id uuid, p_timezone text)
returns table (day date, completed bigint)
language sql stable security definer set search_path = pg_catalog
as $$
  with dates as (
    select (now() at time zone p_timezone)::date - n as day from generate_series(0,13) n
    where private.dataset_access(p_dataset_id, 'admin')
  ), counts as (
    select (completed_at at time zone p_timezone)::date as day, count(*) as total
    from public.samples
    where dataset_id = p_dataset_id and review_status = 'completed' and deleted_at is null
      and completed_at >= ((now() at time zone p_timezone)::date - 13)::timestamp at time zone p_timezone
    group by 1
  )
  select d.day, coalesce(c.total, 0)
  from dates d left join counts c using (day) order by d.day;
$$;
revoke all on function public.daily_completions(uuid, text) from public, anon, authenticated;
grant execute on function public.daily_completions(uuid, text) to authenticated;
