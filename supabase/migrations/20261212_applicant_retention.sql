-- PDPA retention helper for recruitment data. Nothing is scheduled automatically and nothing is
-- deleted until someone calls it. The retention period is a policy decision for the company:
--   select public.purge_old_applicants(365);   -- removes rejected/applied applicants older than 365 days
-- Hired applicants are kept (they become employees). Returns the number of rows deleted.
create or replace function public.purge_old_applicants(retention_days integer)
returns integer
language plpgsql
security invoker
as $$
declare
  removed integer;
begin
  if retention_days is null or retention_days < 30 then
    raise exception 'retention_days must be at least 30';
  end if;
  delete from public.applicants
   where status in ('applied', 'rejected', 'screening')
     and created_at < now() - make_interval(days => retention_days);
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke all on function public.purge_old_applicants(integer) from public, anon, authenticated;
