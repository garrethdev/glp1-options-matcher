-- Health data store, part 5 of 6: row level security and grants.
--
-- The rule: nobody reads or writes a table directly. Row level security is on for every
-- table with no policy for the app, so even a stray grant gives nothing. The app goes
-- through schema api, jobs go through schema jobs, and two human roles get narrow read
-- access that never includes health answers or identity.
--
-- Supabase's security advisor will list most of these tables as "RLS enabled, no policy".
-- That is the intent here, not a gap.

-- 1. Row level security on every table in the seven schemas.
do $$
declare
  t record;
begin
  for t in
    select n.nspname, c.relname
    from pg_catalog.pg_class as c
    join pg_catalog.pg_namespace as n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname in ('ident', 'health', 'consent', 'audit', 'ops', 'api', 'jobs')
  loop
    execute format('alter table %I.%I enable row level security', t.nspname, t.relname);
  end loop;
end
$$;

-- 2. Take away everything that defaults or the host may have handed out.
do $$
declare
  s text;
  r text;
  grantees text[] := array['public'];
begin
  foreach r in array array['anon', 'authenticated', 'service_role'] loop
    if exists (select 1 from pg_catalog.pg_roles where rolname = r) then
      grantees := grantees || r;
    end if;
  end loop;
  foreach s in array array['ident', 'health', 'consent', 'audit', 'ops', 'api', 'jobs'] loop
    foreach r in array grantees loop
      execute format('revoke all on schema %I from %s', s, r);
      execute format('revoke all on all tables in schema %I from %s', s, r);
      execute format('revoke all on all sequences in schema %I from %s', s, r);
      execute format('revoke all on all functions in schema %I from %s', s, r);
    end loop;
  end loop;
end
$$;

-- 3. The app server: functions in api, nothing else.
grant usage on schema api to matcher_api;
grant execute on all functions in schema api to matcher_api;

-- 4. Scheduled jobs: functions in jobs, nothing else.
grant usage on schema jobs to matcher_jobs;
grant execute on all functions in schema jobs to matcher_jobs;

-- 5. Support staff: privacy requests, purge runs and settings. Read only.
grant usage on schema ops to matcher_support;
grant select on ops.privacy_requests, ops.purge_runs, ops.settings to matcher_support;
create policy support_reads on ops.privacy_requests for select to matcher_support using (true);
create policy support_reads on ops.purge_runs for select to matcher_support using (true);
create policy support_reads on ops.settings for select to matcher_support using (true);

-- 6. Auditor: the audit trail, the consent trail and the ops tables. Read only.
grant usage on schema audit, consent, ops to matcher_auditor;
grant select on audit.events, consent.events, consent.policy_versions to matcher_auditor;
grant select on ops.privacy_requests, ops.purge_runs, ops.settings to matcher_auditor;
create policy auditor_reads on audit.events for select to matcher_auditor using (true);
create policy auditor_reads on consent.events for select to matcher_auditor using (true);
create policy auditor_reads on consent.policy_versions for select to matcher_auditor using (true);
create policy auditor_reads on ops.privacy_requests for select to matcher_auditor using (true);
create policy auditor_reads on ops.purge_runs for select to matcher_auditor using (true);
create policy auditor_reads on ops.settings for select to matcher_auditor using (true);
