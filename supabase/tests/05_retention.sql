-- Retention: what is past its date goes, what is not stays, and old history is cleared.
begin;

do $$
declare
  s_old uuid := t.subject_with_consent();
  s_new uuid := t.subject_with_consent();
  s_empty_old uuid := api.create_subject();
  s_empty_new uuid := api.create_subject();
  v_counts jsonb;
  v_rec uuid;
begin
  perform api.attach_identity(s_old, 'old.person@example.com');
  perform api.attach_identity(s_new, 'new.person@example.com');

  -- s_old: everything is past its expiry. Rows are backdated directly, as the owner.
  perform api.save_intake(s_old, t.ct(), 'k1', 1);
  v_rec := api.save_recommendation(s_old, '0.2.0', 'shed-zepbound', 'shed');
  perform api.create_handoff('h_DDDD1111', s_old, 'shed-zepbound', 'shed', v_rec);
  update health.intakes set created_at = now() - interval '100 days', expires_at = now() - interval '10 days' where subject_id = s_old;
  update health.recommendations set created_at = now() - interval '400 days', expires_at = now() - interval '35 days' where subject_id = s_old;
  update health.handoffs set created_at = now() - interval '400 days', expires_at = now() - interval '35 days' where subject_id = s_old;
  update health.subjects set created_at = now() - interval '400 days' where id in (s_old, s_empty_old);

  -- s_new: fresh rows.
  perform api.save_intake(s_new, t.ct(), 'k1', 1);
  perform api.create_handoff('h_DDDD2222', s_new, 'shed-zepbound', 'shed');

  perform t.ok((select count(*) = 0 from api.get_intake(s_old)), 'an expired intake is not returned even before the purge runs');
  perform t.ok((select count(*) = 0 from api.get_handoff('h_DDDD1111')), 'an expired handoff is not returned even before the purge runs');

  v_counts := jobs.purge_expired();
  perform t.ok((v_counts ->> 'intakes')::int = 1 and (v_counts ->> 'recommendations')::int = 1 and (v_counts ->> 'handoffs')::int = 1, 'the purge deletes expired intakes, recommendations and handoffs');
  perform t.ok((v_counts ->> 'subjects')::int = 2, 'the purge deletes old subjects with nothing left');
  perform t.ok((v_counts ->> 'persons')::int = 1 and not exists (select 1 from ident.persons where email = 'old.person@example.com'), 'the purge deletes the identity of a subject that is gone');
  perform t.ok(not exists (select 1 from ident.subject_links where subject_id = s_old), 'the purge deletes the link of a subject that is gone');
  perform t.ok(exists (select 1 from health.subjects where id = s_empty_new), 'a recent empty subject is kept');
  perform t.ok((select count(*) = 1 from health.intakes where subject_id = s_new) and (select count(*) = 1 from health.handoffs where subject_id = s_new) and exists (select 1 from ident.persons where email = 'new.person@example.com'), 'fresh rows and their identity are kept');
  perform t.ok((select counts = v_counts from ops.purge_runs order by id desc limit 1), 'each purge run is recorded with its counts');
  perform t.ok(exists (select 1 from audit.events where action = 'purge' and detail = v_counts), 'each purge run is on the audit trail');
  perform t.ok(exists (select 1 from audit.events where action = 'delete' and table_name = 'intakes' and subject_id = s_old), 'purged rows are logged one by one');

  v_counts := jobs.purge_expired();
  perform t.ok((v_counts ->> 'intakes')::int = 0 and (v_counts ->> 'subjects')::int = 0 and (v_counts ->> 'persons')::int = 0, 'a second purge finds nothing more to delete');
end
$$;

-- Old history: consent and audit rows past the record period are cleared, newer ones stay.
-- Backdating a trail row is itself blocked, so the guard is switched off for this one step.
alter table audit.events disable trigger append_only_rows;
alter table consent.events disable trigger append_only_rows;
update audit.events set at = now() - interval '2200 days' where id = (select min(id) from audit.events);
update consent.events set created_at = now() - interval '2200 days' where id = (select min(id) from consent.events);
alter table audit.events enable trigger append_only_rows;
alter table consent.events enable trigger append_only_rows;

do $$
declare
  v_audit bigint := (select count(*) from audit.events);
  v_consent bigint := (select count(*) from consent.events);
  v_counts jsonb;
begin
  v_counts := jobs.purge_expired();
  perform t.ok((v_counts ->> 'audit_events')::int = 1 and (v_counts ->> 'consent_events')::int = 1, 'the purge clears trail rows older than the record period');
  perform t.ok((select count(*) from consent.events) = v_consent - 1, 'newer consent rows are kept');
  perform t.ok((select count(*) from audit.events) >= v_audit - 1, 'newer audit rows are kept');
  perform t.throws('delete from audit.events', 'append_only: rows in audit.events cannot be deleted before%', 'the guard is back on after the purge');
end
$$;

rollback;
