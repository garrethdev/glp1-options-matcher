-- The handoff lifecycle and the reminder job.
begin;

do $$
declare
  s uuid := t.subject_with_consent();
  quiet uuid := t.subject_with_consent();
  v_row health.handoffs;
  v_rec uuid;
begin
  perform api.attach_identity(s, 'handoff.person@example.com');
  perform api.attach_identity(quiet, 'quiet.person@example.com');
  perform api.record_consent(s, 'reminder_email', 'v1');
  v_rec := api.save_recommendation(s, '0.2.0', 'noom-zepbound', 'noom-med');
  perform t.ok(api.save_recommendation(s, '0.2.0') is not null, 'a result with no recommendation can be saved');
  perform t.throws(format('select api.save_recommendation(%L, ''0.2.0'', ''noom-zepbound'')', s), '%recommendations_offer_with_partner%', 'an offer needs its partner');
  perform t.throws(format('select api.create_handoff(''h_FFFF0000'', %L, ''noom-zepbound'', ''noom-med'', %L)', quiet, v_rec), 'invalid: recommendation does not belong to this subject%', 'a handoff cannot point at another person''s recommendation');

  v_row := api.create_handoff('h_FFFF1111', s, 'noom-zepbound', 'noom-med', v_rec, true);
  perform t.ok(v_row.status = 'started' and v_row.remind_consent and v_row.expires_at - v_row.created_at = interval '365 days', 'a handoff starts with the retention period set');
  perform t.throws(format('select api.create_handoff(''h_FFFF1111'', %L, ''noom-zepbound'', ''noom-med'')', s), '%handoffs_pkey%', 'a handoff id cannot be used twice');

  v_row := api.mark_handoff_opened('h_FFFF1111');
  perform t.ok(v_row.status = 'opened' and v_row.opened_at is not null, 'opening a handoff moves it to opened');
  perform t.throws('select api.mark_handoff_opened(''h_missing'')', 'not_found: handoff%', 'an unknown handoff cannot be opened');
  perform t.throws('select api.add_prescription(''h_FFFF1111'', null, ''k1'')', 'invalid: the encrypted prescription id%', 'a prescription id is required');
  perform t.throws('select api.add_prescription(''h_FFFF1111'', convert_to(''RX-PLAIN-TEXT-ID-123456789012345678'', ''UTF8''), ''k1'')', '%handoffs_rx_envelope_v1%', 'a plain text prescription id is refused');

  -- Reminders: only with consent, only after the delay, only once, never after the id is in.
  perform t.ok((select count(*) = 0 from jobs.due_reminders()), 'no reminder is due before the delay has passed');
  update health.handoffs set created_at = now() - interval '25 hours' where id = 'h_FFFF1111';
  perform api.create_handoff('h_FFFF2222', quiet, 'shed-zepbound', 'shed');
  update health.handoffs set created_at = now() - interval '25 hours' where id = 'h_FFFF2222';
  perform t.ok((select count(*) = 1 and min(handoff_id) = 'h_FFFF1111' and min(email) = 'handoff.person@example.com' and min(partner) = 'noom-med' from jobs.due_reminders()), 'a reminder is due only for the handoff with consent');
  perform t.ok(exists (select 1 from audit.events where action = 'reminder_read' and row_key = 'h_FFFF1111'), 'handing an email to the reminder job is on the audit trail');

  perform api.withdraw_consent(s, 'reminder_email');
  perform t.ok((select not remind_consent from health.handoffs where id = 'h_FFFF1111'), 'withdrawing reminder consent clears the flag on the handoff');
  perform t.ok((select count(*) = 0 from jobs.due_reminders()), 'no reminder after reminder consent is withdrawn');
  -- Even if the flag were left on by mistake, the consent trail decides.
  update health.handoffs set remind_consent = true where id = 'h_FFFF1111';
  perform t.ok((select count(*) = 0 from jobs.due_reminders()), 'the consent trail decides even when the flag on the handoff says yes');
  perform api.record_consent(s, 'reminder_email', 'v1');
  perform t.ok((select count(*) = 1 from jobs.due_reminders()), 'the reminder is due again once consent is back');

  perform jobs.mark_reminded('h_FFFF1111', 'smtp');
  perform t.ok((select count(*) = 0 from jobs.due_reminders()), 'a reminder is sent only once');
  perform t.throws('select jobs.mark_reminded(''h_FFFF1111'', ''smtp'')', 'not_found: handoff waiting for a reminder%', 'a handoff cannot be marked reminded twice');

  v_row := api.add_prescription('h_FFFF1111', t.ct('34'), 'k2');
  perform t.ok(v_row.status = 'completed' and v_row.completed_at is not null and v_row.rx_key_id = 'k2', 'adding the prescription id completes the handoff');
  v_row := api.mark_handoff_opened('h_FFFF1111');
  perform t.ok(v_row.status = 'completed', 'opening a completed handoff leaves it completed');
  perform t.ok((select count(*) = 1 and bool_and(rx_id_ciphertext = t.ct('34')) from api.get_handoff('h_FFFF1111')), 'a handoff is read back through the api');

  -- A handoff with no reminder yet and an id already in is never due.
  perform api.record_consent(quiet, 'reminder_email', 'v1');
  perform api.create_handoff('h_FFFF3333', quiet, 'shed-zepbound', 'shed', null, true);
  update health.handoffs set created_at = now() - interval '25 hours' where id = 'h_FFFF3333';
  perform api.add_prescription('h_FFFF3333', t.ct('56'), 'k1');
  perform t.ok((select count(*) = 0 from jobs.due_reminders()), 'no reminder once the prescription id is in');
end
$$;

rollback;
