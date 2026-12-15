-- Health data store, part 6 of 6: run the retention purge every day.
--
-- Uses pg_cron where the host offers it (Supabase does). Where it is missing, or the role
-- applying this is not allowed to use it, this part is skipped with a notice and the purge
-- has to be called from outside: select jobs.purge_expired();

do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pg_cron') then
    raise notice 'pg_cron is not available here. Schedule jobs.purge_expired() from outside.';
    return;
  end if;
  begin
    execute 'create extension if not exists pg_cron';
    -- 08:17 UTC every day. Scheduling under the same name replaces the earlier schedule.
    execute 'select cron.schedule(''matcher-retention-purge'', ''17 8 * * *'', ''select jobs.purge_expired()'')';
  exception when others then
    raise notice 'The daily purge was not scheduled here (%). See docs/DATABASE.md.', sqlerrm;
  end;
end
$$;
