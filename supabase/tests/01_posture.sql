-- Posture check. Reads the catalog only and changes nothing, so it is also safe to run
-- against a live project after the migrations are applied. Any failure raises an error.
do $$
declare
  v_schemas text[] := array['ident', 'health', 'consent', 'audit', 'ops', 'api', 'jobs'];
  v_locked_out text[] := array['anon', 'authenticated', 'service_role'];
  v_bad text;
begin
  -- 1. Row level security is on for every table.
  select string_agg(n.nspname || '.' || c.relname, ', ') into v_bad
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind = 'r' and n.nspname = any (v_schemas) and not c.relrowsecurity;
  if v_bad is not null then raise exception 'FAILED: tables without row level security: %', v_bad; end if;
  raise notice 'ok - row level security is on for every table';

  -- 2. public and the built-in API roles hold nothing: no schema, table, sequence or function.
  select string_agg(distinct what, ', ') into v_bad from (
    select 'schema ' || n.nspname as what
    from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
    where n.nspname = any (v_schemas)
      and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname = any (v_locked_out)))
    union all
    select 'relation ' || n.nspname || '.' || c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace,
         aclexplode(coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's'::"char" else 'r'::"char" end, c.relowner))) a
    where n.nspname = any (v_schemas) and c.relkind in ('r', 'v', 'm', 'S', 'p')
      and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname = any (v_locked_out)))
    union all
    select 'function ' || n.nspname || '.' || p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
         aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
    where n.nspname = any (v_schemas)
      and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname = any (v_locked_out)))
  ) x;
  if v_bad is not null then raise exception 'FAILED: open to public or a built-in API role: %', v_bad; end if;
  raise notice 'ok - public, anon, authenticated and service_role hold no rights';

  -- 3. Every function pins its search_path. Every api and jobs function is security definer.
  select string_agg(n.nspname || '.' || p.proname, ', ') into v_bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = any (v_schemas)
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%');
  if v_bad is not null then raise exception 'FAILED: functions without a pinned search_path: %', v_bad; end if;
  select string_agg(n.nspname || '.' || p.proname, ', ') into v_bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('api', 'jobs') and not p.prosecdef;
  if v_bad is not null then raise exception 'FAILED: api or jobs functions that are not security definer: %', v_bad; end if;
  raise notice 'ok - functions pin search_path, api and jobs are security definer';

  -- 4. Identity is separate: no foreign key joins ident to any other schema, either way.
  select string_agg(con.conname, ', ') into v_bad
  from pg_constraint con
  join pg_class c1 on c1.oid = con.conrelid join pg_namespace n1 on n1.oid = c1.relnamespace
  join pg_class c2 on c2.oid = con.confrelid join pg_namespace n2 on n2.oid = c2.relnamespace
  where con.contype = 'f' and (n1.nspname = 'ident') <> (n2.nspname = 'ident')
    and (n1.nspname = any (v_schemas) or n2.nspname = any (v_schemas));
  if v_bad is not null then raise exception 'FAILED: foreign keys that tie identity to other data: %', v_bad; end if;
  raise notice 'ok - no foreign key ties identity to health, consent, audit or ops';

  -- 5. No identity columns outside ident, and no readable answer columns in health.
  select string_agg(table_schema || '.' || table_name || '.' || column_name, ', ') into v_bad
  from information_schema.columns
  where table_schema = any (v_schemas) and table_schema <> 'ident'
    and (column_name ~ '(email|phone|name|address|birth|ssn)' and column_name not in ('schema_name', 'table_name'));
  if v_bad is not null then raise exception 'FAILED: identity columns outside ident: %', v_bad; end if;
  select string_agg(table_name || '.' || column_name, ', ') into v_bad
  from information_schema.columns
  where table_schema = 'health' and data_type in ('json', 'jsonb');
  if v_bad is not null then raise exception 'FAILED: readable json columns in health: %', v_bad; end if;
  raise notice 'ok - identity columns live only in ident, health holds no readable json';

  -- 6. The app and job roles hold no table rights at all. Human roles see no health or identity.
  select string_agg(r.rolname || ' on ' || n.nspname || '.' || c.relname, ', ') into v_bad
  from pg_class c join pg_namespace n on n.oid = c.relnamespace,
       pg_roles r
  where c.relkind = 'r' and n.nspname = any (v_schemas)
    and (
      (r.rolname in ('matcher_api', 'matcher_jobs')
        and has_table_privilege(r.oid, c.oid, 'select, insert, update, delete, truncate'))
      or (r.rolname in ('matcher_support', 'matcher_auditor')
        and (n.nspname in ('ident', 'health') and has_table_privilege(r.oid, c.oid, 'select, insert, update, delete, truncate')
             or has_table_privilege(r.oid, c.oid, 'insert, update, delete, truncate'))));
  if v_bad is not null then raise exception 'FAILED: table rights that should not exist: %', v_bad; end if;
  select string_agg(r.rolname || ' on ' || n.nspname, ', ') into v_bad
  from pg_namespace n, pg_roles r
  where n.nspname = any (v_schemas) and has_schema_privilege(r.oid, n.oid, 'usage')
    and ((r.rolname = 'matcher_api' and n.nspname <> 'api')
      or (r.rolname = 'matcher_jobs' and n.nspname <> 'jobs')
      or (r.rolname = 'matcher_support' and n.nspname <> 'ops')
      or (r.rolname = 'matcher_auditor' and n.nspname not in ('audit', 'consent', 'ops')));
  if v_bad is not null then raise exception 'FAILED: schema access that should not exist: %', v_bad; end if;
  raise notice 'ok - app and job roles reach functions only, human roles reach no health or identity';

  -- 6b. Function rights: the app role runs every api function and nothing else, the jobs role
  -- runs every jobs function and nothing else, the human roles run none.
  select string_agg(r.rolname || ' on ' || n.nspname || '.' || p.proname, ', ') into v_bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace, pg_roles r
  where n.nspname = any (v_schemas)
    and r.rolname in ('matcher_api', 'matcher_jobs', 'matcher_support', 'matcher_auditor')
    and has_function_privilege(r.oid, p.oid, 'execute')
      <> ((r.rolname = 'matcher_api' and n.nspname = 'api') or (r.rolname = 'matcher_jobs' and n.nspname = 'jobs'));
  if v_bad is not null then raise exception 'FAILED: function rights are not as designed: %', v_bad; end if;
  raise notice 'ok - function rights are exactly the api for the app and jobs for the jobs role';

  -- 7. Nothing is published for replication or realtime.
  select string_agg(schemaname || '.' || tablename, ', ') into v_bad
  from pg_publication_tables where schemaname = any (v_schemas);
  if v_bad is not null then raise exception 'FAILED: tables in a publication: %', v_bad; end if;
  raise notice 'ok - no table is in a publication';

  -- 8. The append only guards are in place and switched on.
  if (select count(*) from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
      where tg.tgname in ('append_only_rows', 'append_only_truncate') and tg.tgenabled = 'O'
        and (n.nspname, c.relname) in (('audit', 'events'), ('consent', 'events'))) <> 4 then
    raise exception 'FAILED: append only guards are missing or switched off';
  end if;
  raise notice 'ok - append only guards are on for the audit and consent trails';

  -- 9. Every table with personal data has the audit trigger, switched on.
  select string_agg(want.s || '.' || want.t, ', ') into v_bad
  from (values ('ident', 'persons'), ('ident', 'subject_links'), ('health', 'subjects'), ('health', 'intakes'),
               ('health', 'recommendations'), ('health', 'handoffs'), ('consent', 'policy_versions'),
               ('ops', 'settings'), ('ops', 'privacy_requests')) as want (s, t)
  where not exists (
    select 1 from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = want.s and c.relname = want.t and tg.tgname = 'audit_rows' and tg.tgenabled = 'O');
  if v_bad is not null then raise exception 'FAILED: tables without the audit trigger: %', v_bad; end if;
  raise notice 'ok - audit triggers are on for every table with personal data';

  -- 10. The four roles exist and hold no special powers.
  select string_agg(rolname, ', ') into v_bad
  from pg_roles
  where rolname in ('matcher_api', 'matcher_jobs', 'matcher_support', 'matcher_auditor')
    and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication);
  if v_bad is not null then raise exception 'FAILED: roles with powers they should not have: %', v_bad; end if;
  if (select count(*) from pg_roles where rolname in ('matcher_api', 'matcher_jobs', 'matcher_support', 'matcher_auditor')) <> 4 then
    raise exception 'FAILED: the four roles are not all present';
  end if;
  raise notice 'ok - the four roles exist with no special powers';
end
$$;
