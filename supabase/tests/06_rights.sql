-- Privacy rights: a copy of what we hold, and erasure that leaves nothing that leads back.
begin;

do $$
declare
  s uuid := t.subject_with_consent();
  other uuid := t.subject_with_consent();
  v_person uuid;
  v_export jsonb;
  v_counts jsonb;
  v_req uuid;
begin
  v_person := api.attach_identity(s, '  Rights.Person@Example.com ');
  perform t.ok((select email = 'rights.person@example.com' from ident.persons where id = v_person), 'the email is trimmed and lower cased');
  perform t.ok(api.attach_identity(s, 'rights.person@example.com') = v_person, 'attaching the same email again changes nothing');
  perform t.throws(format('select api.attach_identity(%L, ''someone.else@example.com'')', s), 'identity_in_use: this subject already has another identity%', 'a subject cannot take a second identity');
  perform t.throws(format('select api.attach_identity(%L, ''rights.person@example.com'')', other), 'identity_in_use: this identity already belongs to a subject%', 'an email cannot be attached to a second subject');
  perform t.throws(format('select api.attach_identity(%L, ''not an email'')', other), '%persons_email_shape%', 'a malformed email is refused');
  perform t.ok(api.find_subject('RIGHTS.person@example.com') = s, 'a verified email finds its subject');
  perform t.ok(api.find_subject('nobody@example.com') is null, 'an unknown email finds nothing');

  perform api.record_consent(s, 'share_health', 'v1', 'shed');
  perform api.save_intake(s, t.ct(), 'k1', 1);
  perform api.save_recommendation(s, '0.2.0', 'shed-zepbound', 'shed', null, t.ct('ef'), 'k1');
  perform api.create_handoff('h_EEEE1111', s, 'shed-zepbound', 'shed', null, false, true);
  perform api.add_prescription('h_EEEE1111', t.ct('12'), 'k1');
  perform api.save_intake(other, t.ct(), 'k1', 1);

  -- Access: one call returns everything held for the subject.
  v_export := api.export_subject(s);
  perform t.ok(v_export -> 'identity' ->> 'email' = 'rights.person@example.com', 'the export carries the identity');
  perform t.ok(jsonb_array_length(v_export -> 'intakes') = 1 and jsonb_array_length(v_export -> 'recommendations') = 1 and jsonb_array_length(v_export -> 'handoffs') = 1 and jsonb_array_length(v_export -> 'consent_events') = 2, 'the export carries every intake, recommendation, handoff and consent event');
  perform t.ok(decode(v_export -> 'intakes' -> 0 ->> 'answers_ciphertext_base64', 'base64') = t.ct(), 'the export carries the ciphertext for the app to decrypt');
  perform t.ok(exists (select 1 from audit.events where action = 'export' and subject_id = s), 'an export is on the audit trail');
  perform t.throws('select api.export_subject(gen_random_uuid())', 'not_found: subject%', 'an export for an unknown subject is refused');

  -- Requests are tracked with a deadline.
  v_req := api.open_privacy_request('delete', s);
  perform t.ok((select due_at - received_at = interval '45 days' and status = 'open' from ops.privacy_requests where id = v_req), 'a privacy request gets a 45 day deadline');
  perform t.throws(format('select api.close_privacy_request(%L, ''maybe'', ''staff-1'')', v_req), 'invalid: status must be done or refused%', 'a request can only be closed as done or refused');

  -- Erasure.
  v_counts := api.erase_subject(s);
  perform t.ok((v_counts ->> 'intakes')::int = 1 and (v_counts ->> 'recommendations')::int = 1 and (v_counts ->> 'handoffs')::int = 1 and (v_counts ->> 'persons')::int = 1 and (v_counts ->> 'subjects')::int = 1, 'erasure reports what it deleted');
  perform t.ok(not exists (select 1 from health.subjects where id = s)
    and not exists (select 1 from health.intakes where subject_id = s)
    and not exists (select 1 from health.recommendations where subject_id = s)
    and not exists (select 1 from health.handoffs where subject_id = s), 'erasure deletes every health row');
  perform t.ok(not exists (select 1 from ident.persons where id = v_person) and not exists (select 1 from ident.subject_links where subject_id = s), 'erasure deletes the identity and the link');
  perform t.ok(api.find_subject('rights.person@example.com') is null, 'the email no longer leads anywhere');
  perform t.ok((select count(*) = 2 from consent.events where subject_id = s and action = 'withdrawn'), 'erasure records a withdrawal for each consent that was active');
  perform t.ok(exists (select 1 from audit.events where action = 'erase' and subject_id = s and detail ->> 'reason' = 'user_request'), 'erasure is on the audit trail');
  perform t.ok((select count(*) = 1 from health.intakes where subject_id = other), 'erasure leaves other people alone');
  perform t.ok(((api.erase_subject(s)) ->> 'subjects')::int = 0, 'erasing twice is safe');
  perform t.throws(format('select api.erase_subject(%L, ''because'')', other), 'invalid: unknown reason%', 'erasure needs a known reason');

  perform api.close_privacy_request(v_req, 'done', 'staff-1');
  perform t.ok((select status = 'done' and completed_at is not null from ops.privacy_requests where id = v_req), 'a request is closed with who handled it');
  perform t.throws(format('select api.close_privacy_request(%L, ''done'', ''staff-1'')', v_req), 'not_found: open privacy request%', 'a closed request cannot be closed again');
end
$$;

rollback;
