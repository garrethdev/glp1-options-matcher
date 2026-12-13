-- Health data store, part 1 of 6: schemas and roles.
--
-- Seven private schemas. None of them is exposed through the Supabase Data API, and the
-- built-in roles (anon, authenticated, service_role) get no access to any of them.
--
--   ident    who a person is (email). The only place identity lives.
--   health   what a person told us and what we recommended. Keyed on a random subject id.
--   consent  what a person agreed to, and when they took it back. Append only.
--   audit    who touched which row. Append only, never holds values.
--   ops      retention settings, privacy requests, purge runs.
--   api      the only door for the app: security definer functions.
--   jobs     the only door for scheduled work: reminders and the retention purge.
--
-- Four roles, all created without a password and without login. A login password is set by
-- hand at apply time and kept in a secret manager, never in this repo. See docs/DATABASE.md.

create schema if not exists ident;
create schema if not exists health;
create schema if not exists consent;
create schema if not exists audit;
create schema if not exists ops;
create schema if not exists api;
create schema if not exists jobs;

comment on schema ident is 'Identity only. Never joined to health data outside api and jobs functions.';
comment on schema health is 'Health answers, recommendations and handoffs, keyed on a random subject id. No names, no emails.';
comment on schema consent is 'Consent events and policy versions. Append only.';
comment on schema audit is 'Row level audit trail. Append only. Holds keys and column names, never values.';
comment on schema ops is 'Retention settings, privacy requests and purge runs.';
comment on schema api is 'Security definer functions for the app server. The only way in.';
comment on schema jobs is 'Security definer functions for scheduled jobs.';

do $$
declare
  r text;
begin
  foreach r in array array['matcher_api', 'matcher_jobs', 'matcher_support', 'matcher_auditor'] loop
    if not exists (select 1 from pg_catalog.pg_roles where rolname = r) then
      execute format('create role %I nologin noinherit', r);
    end if;
  end loop;
end
$$;

comment on role matcher_api is 'App server. May only execute functions in schema api.';
comment on role matcher_jobs is 'Scheduled jobs. May only execute functions in schema jobs.';
comment on role matcher_support is 'Support staff. Reads privacy requests and purge runs. No health data, no identity.';
comment on role matcher_auditor is 'Auditor. Reads the audit trail, consent events and ops tables. No health answers, no identity.';

-- Nothing is public. Schema usage is handed out one role at a time in part 6.
do $$
declare
  s text;
  r text;
begin
  foreach s in array array['ident', 'health', 'consent', 'audit', 'ops', 'api', 'jobs'] loop
    execute format('revoke all on schema %I from public', s);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_catalog.pg_roles where rolname = r) then
        execute format('revoke all on schema %I from %I', s, r);
      end if;
    end loop;
  end loop;
end
$$;
