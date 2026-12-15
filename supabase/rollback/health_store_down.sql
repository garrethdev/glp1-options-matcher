-- Backs the health data store out again: drops the seven schemas with everything in them,
-- the daily purge schedule and the four roles.
--
-- THIS DELETES ALL DATA IN THOSE SCHEMAS. It is here for test databases and for backing out
-- before any real data exists. It lives outside supabase/migrations so no tool applies it by
-- itself, and it refuses to run unless you pass the confirmation on the command line:
--
--   psql "$DATABASE_URL" -v confirm_drop=health_store -f supabase/rollback/health_store_down.sql

\if :{?confirm_drop}
\else
  \echo 'Refusing to run: pass -v confirm_drop=health_store'
  \quit
\endif
select :'confirm_drop' = 'health_store' as confirmed \gset
\if :confirmed
\else
  \echo 'Refusing to run: confirm_drop must be health_store'
  \quit
\endif

begin;

do $$
begin
  if exists (select 1 from pg_catalog.pg_namespace where nspname = 'cron') then
    begin
      execute 'select cron.unschedule(''matcher-retention-purge'')';
    exception when others then
      raise notice 'No purge schedule to remove (%).', sqlerrm;
    end;
  end if;
end
$$;

drop schema if exists api, jobs, ops, audit, consent, health, ident cascade;

do $$
declare
  r text;
begin
  foreach r in array array['matcher_api', 'matcher_jobs', 'matcher_support', 'matcher_auditor'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname = r) then
      execute format('drop role %I', r);
    end if;
  end loop;
end
$$;

commit;
