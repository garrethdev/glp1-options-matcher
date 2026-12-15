-- Health data store, part 3 of 6: the audit trail and the append only guards.

-- Who is acting. Inside a security definer function current_user is the function owner, so
-- the caller is read from the role setting, then from the login role.
create function audit.actor() returns text
language sql stable
set search_path = ''
as $$
  select coalesce(nullif(pg_catalog.current_setting('role', true), 'none'), session_user::text);
$$;

-- One audit row. request_id is read from the optional setting matcher.request_id, which the
-- app may set per transaction to tie database rows to its own request log.
create function audit.record(
  p_action text, p_schema text, p_table text, p_row_key text, p_subject uuid, p_detail jsonb default '{}'::jsonb
) returns void
language sql
security definer
set search_path = ''
as $$
  insert into audit.events (actor, action, schema_name, table_name, row_key, subject_id, request_id, detail)
  values (
    audit.actor(), p_action, p_schema, p_table, p_row_key, p_subject,
    pg_catalog.left(nullif(pg_catalog.current_setting('matcher.request_id', true), ''), 80),
    coalesce(p_detail, '{}'::jsonb));
$$;

-- Row trigger for every table that holds personal data. Logs the operation, the row key,
-- the subject and, for updates, the names of the columns that changed. Never a value.
--   tg_argv[0] = name of the key column, tg_argv[1] = name of the subject column (optional).
create function audit.log_row_change() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb;
  v_old jsonb;
  v_row jsonb;
  v_changed text[];
  v_subject uuid;
begin
  if tg_op in ('INSERT', 'UPDATE') then v_new := pg_catalog.to_jsonb(new); end if;
  if tg_op in ('UPDATE', 'DELETE') then v_old := pg_catalog.to_jsonb(old); end if;
  v_row := coalesce(v_new, v_old);
  if tg_op = 'UPDATE' then
    select pg_catalog.array_agg(n.key order by n.key) into v_changed
    from pg_catalog.jsonb_each(v_new) as n
    where n.value is distinct from (v_old -> n.key);
    if v_changed is null then return null; end if;
  end if;
  if tg_nargs > 1 then v_subject := (v_row ->> tg_argv[1])::uuid; end if;
  perform audit.record(
    pg_catalog.lower(tg_op), tg_table_schema::text, tg_table_name::text, v_row ->> tg_argv[0], v_subject,
    case when v_changed is null then '{}'::jsonb
         else pg_catalog.jsonb_build_object('columns', pg_catalog.to_jsonb(v_changed)) end);
  return null;
end
$$;

create trigger audit_rows after insert or update or delete on ident.persons
  for each row execute function audit.log_row_change('id');
create trigger audit_rows after insert or update or delete on ident.subject_links
  for each row execute function audit.log_row_change('person_id');
create trigger audit_rows after insert or update or delete on health.subjects
  for each row execute function audit.log_row_change('id', 'id');
create trigger audit_rows after insert or update or delete on health.intakes
  for each row execute function audit.log_row_change('id', 'subject_id');
create trigger audit_rows after insert or update or delete on health.recommendations
  for each row execute function audit.log_row_change('id', 'subject_id');
create trigger audit_rows after insert or update or delete on health.handoffs
  for each row execute function audit.log_row_change('id', 'subject_id');
create trigger audit_rows after insert or update or delete on consent.policy_versions
  for each row execute function audit.log_row_change('id');
create trigger audit_rows after insert or update or delete on ops.settings
  for each row execute function audit.log_row_change('key');
create trigger audit_rows after insert or update or delete on ops.privacy_requests
  for each row execute function audit.log_row_change('id', 'subject_id');

-- Append only guard for audit.events and consent.events. A row can never be changed. It can
-- be deleted only once it is older than record_retention_days, which is how the purge job
-- clears old history. Applies to every role, the table owner included.
create function audit.append_only() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_days integer;
  v_at timestamptz;
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'append_only: % cannot be truncated', tg_table_schema || '.' || tg_table_name
      using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    raise exception 'append_only: rows in % cannot be changed', tg_table_schema || '.' || tg_table_name
      using errcode = 'P0001';
  end if;
  select s.value into v_days from ops.settings as s where s.key = 'record_retention_days';
  v_at := (pg_catalog.to_jsonb(old) ->> tg_argv[0])::timestamptz;
  if v_days is null or v_at > pg_catalog.now() - pg_catalog.make_interval(days => v_days) then
    raise exception 'append_only: rows in % cannot be deleted before the retention period ends',
      tg_table_schema || '.' || tg_table_name using errcode = 'P0001';
  end if;
  return old;
end
$$;

create trigger append_only_rows before update or delete on audit.events
  for each row execute function audit.append_only('at');
create trigger append_only_truncate before truncate on audit.events
  for each statement execute function audit.append_only();
create trigger append_only_rows before update or delete on consent.events
  for each row execute function audit.append_only('created_at');
create trigger append_only_truncate before truncate on consent.events
  for each statement execute function audit.append_only();

-- The retention settings themselves cannot be deleted, only changed, and every change is in
-- the audit trail through the row trigger above.
create function ops.keep_settings() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'settings: rows in ops.settings cannot be removed' using errcode = 'P0001';
end
$$;

create trigger keep_settings before delete on ops.settings
  for each row execute function ops.keep_settings();
create trigger keep_settings_truncate before truncate on ops.settings
  for each statement execute function ops.keep_settings();

create function ops.touch_settings() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := pg_catalog.now();
  return new;
end
$$;

create trigger touch_settings before update on ops.settings
  for each row execute function ops.touch_settings();

-- Statement level audit through pgaudit, where the host offers it (Supabase does). The human
-- roles get every read and write logged to the Postgres log, on top of the table above.
-- Skipped quietly where the extension is missing or the setting is not allowed.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_available_extensions where name = 'pgaudit') then
    raise notice 'pgaudit is not available here. Skipped.';
    return;
  end if;
  begin
    execute 'create extension if not exists pgaudit';
  exception when others then
    raise notice 'pgaudit could not be enabled here (%). See docs/DATABASE.md.', sqlerrm;
    return;
  end;
  begin
    execute 'alter role matcher_support set pgaudit.log = ''read, write''';
    execute 'alter role matcher_auditor set pgaudit.log = ''read, write''';
  exception when others then
    raise notice 'pgaudit is on, but per role logging was not set (%). See docs/DATABASE.md.', sqlerrm;
  end;
end
$$;
