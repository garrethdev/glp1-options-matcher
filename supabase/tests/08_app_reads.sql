-- The two reads added for the app server: consent status and a subject's own handoffs.
begin;

do $$
declare
  s uuid := t.subject_with_consent();
  other uuid := t.subject_with_consent();
  v jsonb;
  n integer;
begin
  v := api.consent_status(s);
  perform t.ok(v -> 'policies' ->> 'collect_health' = 'v1' and v -> 'policies' ->> 'share_health' = 'v1', 'consent status lists the policy version in force for each kind');
  perform t.ok(jsonb_array_length(v -> 'active') = 1 and v -> 'active' -> 0 ->> 'kind' = 'collect_health' and v -> 'active' -> 0 ->> 'policy_version' = 'v1', 'consent status lists what is active with its policy version');
  perform t.ok((v ->> 'has_email')::boolean = false, 'consent status says there is no email on file');

  perform api.record_consent(s, 'share_health', 'v1', 'noom-med');
  perform api.record_consent(s, 'share_health', 'v1', 'shed');
  perform api.withdraw_consent(s, 'share_health', 'shed');
  perform api.attach_identity(s, 'status.person@example.com');
  v := api.consent_status(s);
  perform t.ok(jsonb_array_length(v -> 'active') = 2
    and exists (select 1 from jsonb_array_elements(v -> 'active') as a where a ->> 'kind' = 'share_health' and a ->> 'recipient' = 'noom-med')
    and not exists (select 1 from jsonb_array_elements(v -> 'active') as a where a ->> 'recipient' = 'shed'),
    'a withdrawn consent drops out of the active list, the others stay');
  perform t.ok((v ->> 'has_email')::boolean, 'consent status says an email is on file once one is attached');
  perform t.ok(v::text not like '%status.person%', 'consent status never returns the email itself');

  -- A newer policy version takes over once it is in force, not before.
  insert into consent.policy_versions (kind, version, text_sha256, effective_at)
  values ('collect_health', 'v2', sha256('v2'::bytea), now() + interval '1 day');
  perform t.ok(api.consent_status(s) -> 'policies' ->> 'collect_health' = 'v1', 'a policy version that is not in force yet is not offered');
  update consent.policy_versions set effective_at = now() where kind = 'collect_health' and version = 'v2';
  perform t.ok(api.consent_status(s) -> 'policies' ->> 'collect_health' = 'v2', 'the newest policy version in force is the one offered');

  perform t.throws(format('select api.consent_status(%L)', gen_random_uuid()), 'not_found: subject%', 'consent status of an unknown subject is refused');

  -- Handoffs: only her own, only the ones that have not expired, each read audited.
  perform api.create_handoff('h_LIST1111', s, 'noom-zepbound', 'noom-med');
  perform api.create_handoff('h_LIST2222', s, 'shed-comp-sema', 'shed');
  perform api.create_handoff('h_LIST3333', other, 'shed-comp-sema', 'shed');
  update health.handoffs set expires_at = now() - interval '1 minute' where id = 'h_LIST2222';
  select count(*) into n from api.list_handoffs(s);
  perform t.ok(n = 1 and (select min(id) = 'h_LIST1111' from api.list_handoffs(s)), 'a subject sees her own handoffs that have not expired, and nobody else''s');
  perform t.ok(exists (select 1 from audit.events where action = 'read' and row_key = 'h_LIST1111' and subject_id = s), 'listing a handoff is on the audit trail');
  perform t.throws(format('select * from api.list_handoffs(%L)', gen_random_uuid()), 'not_found: subject%', 'handoffs of an unknown subject are refused');
end
$$;

-- The app role can call both. The jobs and human roles cannot.
set local role matcher_api;
do $$
declare
  s uuid := api.create_subject();
begin
  perform t.ok(api.consent_status(s) ? 'active', 'the app role can read consent status');
  perform t.ok((select count(*) = 0 from api.list_handoffs(s)), 'the app role can list handoffs');
end
$$;
reset role;
set local role matcher_jobs;
select t.throws('select api.consent_status(gen_random_uuid())', '%permission denied%', 'the jobs role cannot read consent status');
reset role;
set local role matcher_auditor;
select t.throws('select * from api.list_handoffs(gen_random_uuid())', '%permission denied%', 'the auditor cannot list handoffs');
reset role;

rollback;
