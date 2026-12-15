-- What each role can and cannot do, tested by acting as that role.
begin;
select t.seed_policies();

create temp table ctx on commit drop as
select t.subject_with_consent() as s;
grant select on ctx to public;
select api.save_intake((select s from ctx), t.ct(), 'k1', 1);

-- The app role: functions in api, nothing else.
set local role matcher_api;
select t.ok(api.create_subject() is not null, 'app role can call api functions');
select t.ok((select count(*) = 1 from api.get_intake((select s from ctx))), 'app role reads an intake through the api');
select t.throws('select * from health.intakes', 'permission denied%', 'app role cannot read health tables');
select t.throws('select * from ident.persons', 'permission denied%', 'app role cannot read identity tables');
select t.throws('select * from audit.events', 'permission denied%', 'app role cannot read the audit trail');
select t.throws('select * from consent.events', 'permission denied%', 'app role cannot read the consent trail');
select t.throws('select * from ops.settings', 'permission denied%', 'app role cannot read settings');
select t.throws('insert into health.subjects default values', 'permission denied%', 'app role cannot write tables');
select t.throws('select jobs.purge_expired()', 'permission denied%', 'app role cannot run jobs');
select t.throws('select audit.record(''read'', null, null, null, null)', 'permission denied%', 'app role cannot write audit rows by hand');
select t.throws('select consent.is_active(gen_random_uuid(), ''collect_health'')', 'permission denied%', 'app role cannot call private helpers');
select t.throws('create table api.x (id int)', 'permission denied%', 'app role cannot create objects');
reset role;

-- The jobs role: functions in jobs, nothing else.
set local role matcher_jobs;
select t.ok((select jobs.purge_expired()) is not null, 'jobs role can run the purge');
select t.ok((select count(*) = 0 from jobs.due_reminders()), 'jobs role can ask for due reminders');
select t.throws('select api.create_subject()', 'permission denied%', 'jobs role cannot call the app api');
select t.throws('select * from health.handoffs', 'permission denied%', 'jobs role cannot read health tables');
select t.throws('select * from ident.persons', 'permission denied%', 'jobs role cannot read identity tables');
reset role;

-- Support: ops tables, read only.
set local role matcher_support;
select t.ok((select count(*) = 5 from ops.settings), 'support can read settings');
select t.ok((select count(*) >= 0 from ops.privacy_requests), 'support can read privacy requests');
select t.throws('update ops.settings set value = 1 where key = ''intake_retention_days''', 'permission denied%', 'support cannot change settings');
select t.throws('select * from health.intakes', 'permission denied%', 'support cannot read health answers');
select t.throws('select * from ident.persons', 'permission denied%', 'support cannot read identity');
select t.throws('select * from audit.events', 'permission denied%', 'support cannot read the audit trail');
select t.throws('select api.erase_subject(gen_random_uuid())', 'permission denied%', 'support cannot call the app api');
reset role;

-- Auditor: trails and ops, read only.
set local role matcher_auditor;
select t.ok((select count(*) > 0 from audit.events), 'auditor can read the audit trail');
select t.ok((select count(*) > 0 from consent.events), 'auditor can read the consent trail');
select t.ok((select count(*) = 5 from ops.settings), 'auditor can read settings');
select t.throws('delete from audit.events', 'permission denied%', 'auditor cannot delete audit rows');
select t.throws('insert into consent.events (subject_id, kind, action) values (gen_random_uuid(), ''collect_health'', ''withdrawn'')', 'permission denied%', 'auditor cannot write consent rows');
select t.throws('select * from health.intakes', 'permission denied%', 'auditor cannot read health answers');
select t.throws('select * from health.handoffs', 'permission denied%', 'auditor cannot read handoffs');
select t.throws('select * from ident.persons', 'permission denied%', 'auditor cannot read identity');
reset role;

-- The built-in Supabase roles, the service role included, get nothing.
set local role service_role;
select t.throws('select * from health.intakes', 'permission denied%', 'service role cannot read health tables');
select t.throws('select * from ident.persons', 'permission denied%', 'service role cannot read identity tables');
select t.throws('select api.create_subject()', 'permission denied%', 'service role cannot call the api');
select t.throws('select jobs.purge_expired()', 'permission denied%', 'service role cannot run jobs');
reset role;
set local role authenticated;
select t.throws('select * from health.intakes', 'permission denied%', 'signed in users cannot read health tables');
select t.throws('select api.create_subject()', 'permission denied%', 'signed in users cannot call the api');
reset role;
set local role anon;
select t.throws('select * from health.intakes', 'permission denied%', 'anonymous users cannot read health tables');
select t.throws('select api.get_intake(gen_random_uuid())', 'permission denied%', 'anonymous users cannot call the api');
reset role;

-- Row level security still denies when a table grant slips through by mistake.
grant usage on schema health to authenticated;
grant select on health.intakes to authenticated;
set local role authenticated;
select t.ok((select count(*) = 0 from health.intakes), 'row level security hides rows even after a stray grant');
reset role;

rollback;
