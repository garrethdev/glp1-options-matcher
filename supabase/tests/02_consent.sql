-- Consent gates: nothing about health is stored or shared without the matching consent.
begin;
select t.seed_policies();

do $$
declare
  s uuid := api.create_subject();
  v_intake uuid;
  v_counts jsonb;
begin
  -- No consent yet.
  perform t.throws(format('select api.save_intake(%L, t.ct(), ''k1'', 1)', s), 'consent_required: collect_health%', 'intake refused without consent to collect');
  perform t.throws(format('select api.save_recommendation(%L, ''0.2.0'', ''noom-zepbound'', ''noom-med'')', s), 'consent_required: collect_health%', 'recommendation refused without consent to collect');
  perform t.throws(format('select api.create_handoff(''h_AAAA1111'', %L, ''noom-zepbound'', ''noom-med'')', s), 'consent_required: collect_health%', 'handoff refused without consent to collect');
  perform t.throws(format('select api.record_consent(%L, ''collect_health'', ''v999'')', s), 'invalid: unknown policy version%', 'consent refused for an unknown policy version');
  perform t.throws(format('select api.record_consent(%L, ''share_health'', ''v1'')', s), '%events_share_names_recipient%', 'share consent must name the recipient');
  perform t.throws(format('select api.record_consent(%L, ''collect_health'', ''v1'', null, ''web'', %L::jsonb)', s, jsonb_build_object('blob', repeat('x', 3000))), '%events_evidence_small%', 'consent evidence cannot carry a large payload');

  -- With consent to collect.
  perform api.record_consent(s, 'collect_health', 'v1', null, 'web', '{"control": "checkbox"}');
  v_intake := api.save_intake(s, t.ct(), 'k1', 1);
  perform t.ok(v_intake is not null, 'intake saved once consent to collect is on record');
  perform api.save_intake(s, t.ct('cd'), 'k1', 1);
  perform t.ok((select count(*) = 1 from health.intakes where subject_id = s), 'a new intake replaces the old one');
  perform t.ok((select expires_at - created_at = interval '90 days' from health.intakes where subject_id = s), 'intake expiry follows the retention setting');

  -- Sharing needs its own consent, by partner name.
  perform t.throws(format('select api.create_handoff(''h_AAAA1111'', %L, ''noom-zepbound'', ''noom-med'', null, false, true)', s), 'consent_required: share_health for noom-med%', 'prefilled handoff refused without consent to share');
  perform api.record_consent(s, 'share_health', 'v1', 'shed');
  perform t.throws(format('select api.create_handoff(''h_AAAA1111'', %L, ''noom-zepbound'', ''noom-med'', null, false, true)', s), 'consent_required: share_health for noom-med%', 'consent to share with one partner does not cover another');
  perform api.record_consent(s, 'share_health', 'v1', 'noom-med');
  perform api.create_handoff('h_AAAA1111', s, 'noom-zepbound', 'noom-med', null, false, true);
  perform t.ok(exists (select 1 from health.handoffs where id = 'h_AAAA1111' and shares_health), 'prefilled handoff allowed with consent for that partner');
  perform api.create_handoff('h_AAAA2222', s, 'shed-zepbound', 'shed');
  perform t.ok(true, 'plain handoff needs no consent to share');

  -- Reminders need consent and an email on file.
  perform t.throws(format('select api.create_handoff(''h_AAAA3333'', %L, ''shed-zepbound'', ''shed'', null, true)', s), 'consent_required: reminder_email%', 'reminder refused without reminder consent');
  perform api.record_consent(s, 'reminder_email', 'v1');
  perform t.throws(format('select api.create_handoff(''h_AAAA3333'', %L, ''shed-zepbound'', ''shed'', null, true)', s), 'invalid: a reminder needs an email on file%', 'reminder refused without an email on file');
  perform api.attach_identity(s, 'Person@Example.com');
  perform api.create_handoff('h_AAAA3333', s, 'shed-zepbound', 'shed', null, true);
  perform t.ok((select remind_consent from health.handoffs where id = 'h_AAAA3333'), 'reminder handoff saved with consent and an email');

  -- Taking back reminder consent switches reminders off, nothing else.
  v_counts := api.withdraw_consent(s, 'reminder_email');
  perform t.ok((v_counts ->> 'reminders_switched_off')::int = 1, 'withdrawing reminder consent switches reminders off');
  perform t.ok((select count(*) = 3 from health.handoffs where subject_id = s), 'withdrawing reminder consent deletes nothing');

  -- Taking back sharing consent stops the next share.
  perform api.withdraw_consent(s, 'share_health', 'noom-med');
  perform t.throws(format('select api.create_handoff(''h_AAAA4444'', %L, ''noom-zepbound'', ''noom-med'', null, false, true)', s), 'consent_required: share_health for noom-med%', 'sharing refused after consent to share is withdrawn');

  -- Taking back consent to collect deletes the health data.
  v_counts := api.withdraw_consent(s, 'collect_health');
  perform t.ok((v_counts ->> 'intakes_deleted')::int = 1 and (v_counts ->> 'handoffs_deleted')::int = 3, 'withdrawing consent to collect reports what it deleted');
  perform t.ok(not exists (select 1 from health.intakes where subject_id = s)
    and not exists (select 1 from health.handoffs where subject_id = s)
    and not exists (select 1 from health.recommendations where subject_id = s), 'withdrawing consent to collect deletes the health rows');
  perform t.throws(format('select api.save_intake(%L, t.ct(), ''k1'', 1)', s), 'consent_required: collect_health%', 'intake refused again after withdrawal');
  perform t.ok((select count(*) from consent.events where subject_id = s) = 7, 'every grant and withdrawal is on the consent trail');

  -- Granting again works.
  perform api.record_consent(s, 'collect_health', 'v1');
  perform api.save_intake(s, t.ct(), 'k1', 1);
  perform t.ok(true, 'consent can be granted again after a withdrawal');
end
$$;

-- Envelope and shape checks on what is stored.
do $$
declare
  s uuid := t.subject_with_consent();
begin
  perform t.throws(format('select api.save_intake(%L, convert_to(''{"weightLb": 230}'', ''UTF8''), ''k1'', 1)', s), '%intakes_envelope_v1%', 'plain json is refused where ciphertext belongs');
  perform t.throws(format('select api.save_intake(%L, ''\x0102''::bytea, ''k1'', 1)', s), '%intakes_envelope_v1%', 'a too short ciphertext is refused');
  perform t.throws(format('select api.save_intake(%L, t.ct(), ''Bad Key'', 1)', s), '%intakes_key_id_check%', 'a malformed key id is refused');
  perform t.throws(format('select api.create_handoff(''no spaces'', %L, ''shed-zepbound'', ''shed'')', s), '%handoffs_id_check%', 'a malformed handoff id is refused');
  perform t.throws(format('select api.create_handoff(''h_BBBB1111'', %L, ''Shed Zepbound'', ''shed'')', s), '%handoffs_offer_check%', 'a malformed offer id is refused');
  perform t.throws('select api.save_intake(gen_random_uuid(), t.ct(), ''k1'', 1)', 'not_found: subject%', 'an unknown subject is refused');
end
$$;

rollback;
