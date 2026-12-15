-- The audit trail: every touch is logged, values never are, and the trail cannot be edited.
begin;

do $$
declare
  s uuid := t.subject_with_consent();
  v_intake uuid;
  v_before bigint;
begin
  perform api.attach_identity(s, 'audit.person@example.com');
  v_intake := api.save_intake(s, t.ct('ab'), 'k1', 1);
  perform t.ok(exists (select 1 from audit.events where action = 'insert' and schema_name = 'health' and table_name = 'intakes' and row_key = v_intake::text and subject_id = s), 'saving an intake is logged with its key and subject');
  perform t.ok(exists (select 1 from audit.events where action = 'insert' and schema_name = 'ident' and table_name = 'persons' and subject_id is null), 'identity rows are logged without the subject id');

  select count(*) into v_before from audit.events where action = 'read';
  perform * from api.get_intake(s);
  perform t.ok((select count(*) from audit.events where action = 'read' and row_key = v_intake::text) = 1 and (select count(*) from audit.events where action = 'read') = v_before + 1, 'reading an intake is logged');

  perform set_config('matcher.request_id', 'req-123', true);
  perform api.create_handoff('h_CCCC1111', s, 'shed-zepbound', 'shed');
  perform api.mark_handoff_opened('h_CCCC1111');
  perform t.ok(exists (select 1 from audit.events where action = 'update' and table_name = 'handoffs' and row_key = 'h_CCCC1111' and detail -> 'columns' @> '["opened_at", "status"]' and request_id = 'req-123'), 'an update logs the changed column names and the request id');
  perform api.mark_handoff_opened('h_CCCC1111');
  perform t.ok((select count(*) = 1 from audit.events where action = 'update' and row_key = 'h_CCCC1111'), 'an update that changes nothing is not logged');
  perform set_config('matcher.request_id', '', true);

  perform t.ok(not exists (select 1 from audit.events where detail::text like '%abab%' or detail::text ilike '%example.com%' or coalesce(row_key, '') ilike '%example.com%'), 'the audit trail holds no ciphertext and no email');

  perform t.ok((select actor from audit.events order by id desc limit 1) = session_user, 'the actor is the login role when no role is set');

  perform t.throws('update audit.events set actor = ''someone else''', 'append_only: rows in audit.events cannot be changed%', 'audit rows cannot be changed, even by the owner');
  perform t.throws('delete from audit.events', 'append_only: rows in audit.events cannot be deleted before%', 'audit rows cannot be deleted before retention ends');
  perform t.throws('truncate audit.events', 'append_only: audit.events cannot be truncated%', 'the audit trail cannot be truncated');
  perform t.throws('update consent.events set action = ''granted''', 'append_only: rows in consent.events cannot be changed%', 'consent rows cannot be changed');
  perform t.throws('delete from consent.events', 'append_only: rows in consent.events cannot be deleted before%', 'consent rows cannot be deleted before retention ends');
  perform t.throws('truncate consent.events', 'append_only: consent.events cannot be truncated%', 'the consent trail cannot be truncated');

  update ops.settings set value = 60 where key = 'intake_retention_days';
  perform t.ok(exists (select 1 from audit.events where action = 'update' and schema_name = 'ops' and table_name = 'settings' and row_key = 'intake_retention_days'), 'a retention setting change is logged');
  perform t.ok((select updated_at = now() from ops.settings where key = 'intake_retention_days'), 'a setting change stamps the time');
  perform t.throws('delete from ops.settings', 'settings: rows in ops.settings cannot be removed%', 'retention settings cannot be deleted');
  perform t.throws('update ops.settings set value = 30 where key = ''record_retention_days''', '%settings_sane_value%', 'the record retention period cannot be set below one year');
  perform t.throws('update ops.settings set value = 90 where key = ''privacy_request_due_days''', '%settings_sane_value%', 'the privacy request deadline cannot be set past 45 days');
end
$$;

-- The actor is the acting role when the app role calls in.
set local role matcher_api;
select api.create_subject();
reset role;
select t.ok((select actor from audit.events where action = 'insert' and table_name = 'subjects' order by id desc limit 1) = 'matcher_api', 'the actor is the app role when the app calls');

rollback;
