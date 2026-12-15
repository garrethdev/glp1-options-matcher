-- Health data store, part 4 of 6: the functions the app and the jobs call.
--
-- Every function is security definer with an empty search_path, so it runs with the owner's
-- rights and every name in it is spelled out. The app role can do nothing else.
--
-- Errors start with a fixed word the app can match on:
--   not_found, invalid, consent_required, identity_in_use

-- ---------------------------------------------------------------- helpers (private)

create function ops.setting(p_key text) returns integer
language sql stable
set search_path = ''
as $$
  select s.value from ops.settings as s where s.key = p_key;
$$;

-- The newest event for a subject, kind and recipient decides. No event means no consent.
create function consent.is_active(p_subject uuid, p_kind text, p_recipient text default null) returns boolean
language sql stable
set search_path = ''
as $$
  select coalesce((
    select e.action = 'granted'
    from consent.events as e
    where e.subject_id = p_subject and e.kind = p_kind and e.recipient is not distinct from p_recipient
    order by e.id desc
    limit 1), false);
$$;

create function health.require_subject(p_subject uuid) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if p_subject is null or not exists (select 1 from health.subjects as s where s.id = p_subject) then
    raise exception 'not_found: subject' using errcode = 'P0002';
  end if;
end
$$;

create function consent.require(p_subject uuid, p_kind text, p_recipient text default null) returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if not consent.is_active(p_subject, p_kind, p_recipient) then
    raise exception 'consent_required: %', p_kind || coalesce(' for ' || p_recipient, '') using errcode = 'P0001';
  end if;
end
$$;

-- ---------------------------------------------------------------- subjects and identity

create function api.create_subject() returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into health.subjects default values returning id;
$$;

-- Ties an email (and optionally a Supabase Auth user) to a subject. The app must have
-- verified that the person owns the email before it calls this.
create function api.attach_identity(p_subject uuid, p_email text, p_auth_user_id uuid default null) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := pg_catalog.lower(pg_catalog.btrim(coalesce(p_email, '')));
  v_person uuid;
begin
  perform health.require_subject(p_subject);
  if v_email = '' then
    raise exception 'invalid: email is required' using errcode = 'P0001';
  end if;
  select l.person_id into v_person from ident.subject_links as l where l.subject_id = p_subject;
  if v_person is not null then
    if exists (select 1 from ident.persons as p where p.id = v_person and p.email = v_email) then
      update ident.persons as p set auth_user_id = p_auth_user_id
      where p.id = v_person and p.auth_user_id is null and p_auth_user_id is not null;
      return v_person;
    end if;
    raise exception 'identity_in_use: this subject already has another identity' using errcode = 'P0001';
  end if;
  if exists (select 1 from ident.persons as p
             where p.email = v_email or (p_auth_user_id is not null and p.auth_user_id = p_auth_user_id)) then
    raise exception 'identity_in_use: this identity already belongs to a subject' using errcode = 'P0001';
  end if;
  insert into ident.persons (email, auth_user_id) values (v_email, p_auth_user_id) returning id into v_person;
  insert into ident.subject_links (person_id, subject_id) values (v_person, p_subject);
  return v_person;
end
$$;

-- Finds the subject for a signed in person. Call only after the app has verified the email
-- or the Auth user. Returns null when there is none.
create function api.find_subject(p_email text default null, p_auth_user_id uuid default null) returns uuid
language sql stable
security definer
set search_path = ''
as $$
  select l.subject_id
  from ident.persons as p
  join ident.subject_links as l on l.person_id = p.id
  where (p_auth_user_id is not null and p.auth_user_id = p_auth_user_id)
     or (p_auth_user_id is null and p_email is not null and p.email = pg_catalog.lower(pg_catalog.btrim(p_email)))
  limit 1;
$$;

-- ---------------------------------------------------------------- consent

create function api.record_consent(
  p_subject uuid, p_kind text, p_policy_version text, p_recipient text default null,
  p_surface text default 'web', p_evidence jsonb default '{}'::jsonb
) returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy bigint;
  v_id bigint;
begin
  perform health.require_subject(p_subject);
  select v.id into v_policy from consent.policy_versions as v where v.kind = p_kind and v.version = p_policy_version;
  if v_policy is null then
    raise exception 'invalid: unknown policy version for %', coalesce(p_kind, 'null') using errcode = 'P0001';
  end if;
  insert into consent.events (subject_id, kind, action, recipient, policy_version_id, surface, evidence)
  values (p_subject, p_kind, 'granted', p_recipient, v_policy, coalesce(p_surface, 'web'), coalesce(p_evidence, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end
$$;

-- Taking back consent to collect health data deletes the health data we hold for the subject.
-- Taking back reminder consent switches reminders off on every open handoff.
create function api.withdraw_consent(
  p_subject uuid, p_kind text, p_recipient text default null, p_surface text default 'web'
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_handoffs integer := 0;
  v_recommendations integer := 0;
  v_intakes integer := 0;
  v_reminders integer := 0;
begin
  perform health.require_subject(p_subject);
  insert into consent.events (subject_id, kind, action, recipient, surface)
  values (p_subject, p_kind, 'withdrawn', p_recipient, coalesce(p_surface, 'web'));
  if p_kind = 'collect_health' then
    delete from health.handoffs as h where h.subject_id = p_subject;
    get diagnostics v_handoffs = row_count;
    delete from health.recommendations as r where r.subject_id = p_subject;
    get diagnostics v_recommendations = row_count;
    delete from health.intakes as i where i.subject_id = p_subject;
    get diagnostics v_intakes = row_count;
  elsif p_kind = 'reminder_email' then
    update health.handoffs as h set remind_consent = false where h.subject_id = p_subject and h.remind_consent;
    get diagnostics v_reminders = row_count;
  end if;
  return pg_catalog.jsonb_build_object(
    'handoffs_deleted', v_handoffs, 'recommendations_deleted', v_recommendations,
    'intakes_deleted', v_intakes, 'reminders_switched_off', v_reminders);
end
$$;

-- ---------------------------------------------------------------- health answers

-- Saves the encrypted answers. Refused without consent to collect. One current intake per
-- subject: the older one is deleted in the same transaction.
create function api.save_intake(
  p_subject uuid, p_answers_ciphertext bytea, p_key_id text, p_schema_version integer
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform health.require_subject(p_subject);
  perform consent.require(p_subject, 'collect_health');
  delete from health.intakes as i where i.subject_id = p_subject;
  insert into health.intakes (subject_id, schema_version, answers_ciphertext, key_id, expires_at)
  values (p_subject, p_schema_version, p_answers_ciphertext, p_key_id,
          pg_catalog.now() + pg_catalog.make_interval(days => ops.setting('intake_retention_days')))
  returning id into v_id;
  return v_id;
end
$$;

-- Returns the current intake, if any, and writes a read to the audit trail.
create function api.get_intake(p_subject uuid) returns setof health.intakes
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row health.intakes;
begin
  select i.* into v_row
  from health.intakes as i
  where i.subject_id = p_subject and i.expires_at > pg_catalog.now()
  order by i.created_at desc
  limit 1;
  if not found then return; end if;
  perform audit.record('read', 'health', 'intakes', v_row.id::text, v_row.subject_id);
  return next v_row;
end
$$;

create function api.save_recommendation(
  p_subject uuid, p_engine_version text, p_offer text default null, p_partner text default null,
  p_intake uuid default null, p_detail_ciphertext bytea default null, p_key_id text default null
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  perform health.require_subject(p_subject);
  perform consent.require(p_subject, 'collect_health');
  if p_intake is not null and not exists (
    select 1 from health.intakes as i where i.id = p_intake and i.subject_id = p_subject) then
    raise exception 'invalid: intake does not belong to this subject' using errcode = 'P0001';
  end if;
  insert into health.recommendations (subject_id, intake_id, offer, partner, engine_version, detail_ciphertext, key_id, expires_at)
  values (p_subject, p_intake, p_offer, p_partner, p_engine_version, p_detail_ciphertext, p_key_id,
          pg_catalog.now() + pg_catalog.make_interval(days => ops.setting('handoff_retention_days')))
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------- handoffs

-- Starts a handoff to a partner. Needs consent to collect. If any health answer is passed to
-- the partner (a prefilled form or link), it also needs consent to share with that partner
-- by name. A reminder needs reminder consent and an email on file.
create function api.create_handoff(
  p_id text, p_subject uuid, p_offer text, p_partner text, p_recommendation uuid default null,
  p_remind_consent boolean default false, p_shares_health boolean default false
) returns health.handoffs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row health.handoffs;
begin
  perform health.require_subject(p_subject);
  perform consent.require(p_subject, 'collect_health');
  if coalesce(p_shares_health, false) then
    perform consent.require(p_subject, 'share_health', p_partner);
  end if;
  if coalesce(p_remind_consent, false) then
    perform consent.require(p_subject, 'reminder_email');
    if not exists (select 1 from ident.subject_links as l where l.subject_id = p_subject) then
      raise exception 'invalid: a reminder needs an email on file' using errcode = 'P0001';
    end if;
  end if;
  if p_recommendation is not null and not exists (
    select 1 from health.recommendations as r where r.id = p_recommendation and r.subject_id = p_subject) then
    raise exception 'invalid: recommendation does not belong to this subject' using errcode = 'P0001';
  end if;
  insert into health.handoffs (id, subject_id, recommendation_id, offer, partner, shares_health, remind_consent, expires_at)
  values (p_id, p_subject, p_recommendation, p_offer, p_partner, coalesce(p_shares_health, false),
          coalesce(p_remind_consent, false),
          pg_catalog.now() + pg_catalog.make_interval(days => ops.setting('handoff_retention_days')))
  returning * into v_row;
  return v_row;
end
$$;

create function api.get_handoff(p_id text) returns setof health.handoffs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row health.handoffs;
begin
  select h.* into v_row from health.handoffs as h where h.id = p_id and h.expires_at > pg_catalog.now();
  if not found then return; end if;
  perform audit.record('read', 'health', 'handoffs', v_row.id, v_row.subject_id);
  return next v_row;
end
$$;

create function api.mark_handoff_opened(p_id text) returns health.handoffs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row health.handoffs;
begin
  update health.handoffs as h
  set opened_at = coalesce(h.opened_at, pg_catalog.now()),
      status = case when h.status = 'started' then 'opened' else h.status end
  where h.id = p_id and h.expires_at > pg_catalog.now()
  returning h.* into v_row;
  if not found then
    raise exception 'not_found: handoff' using errcode = 'P0002';
  end if;
  return v_row;
end
$$;

create function api.add_prescription(p_id text, p_rx_id_ciphertext bytea, p_key_id text) returns health.handoffs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row health.handoffs;
begin
  if p_rx_id_ciphertext is null or p_key_id is null then
    raise exception 'invalid: the encrypted prescription id and its key id are required' using errcode = 'P0001';
  end if;
  update health.handoffs as h
  set rx_id_ciphertext = p_rx_id_ciphertext, rx_key_id = p_key_id, status = 'completed',
      completed_at = pg_catalog.now()
  where h.id = p_id and h.expires_at > pg_catalog.now()
  returning h.* into v_row;
  if not found then
    raise exception 'not_found: handoff' using errcode = 'P0002';
  end if;
  return v_row;
end
$$;

-- ---------------------------------------------------------------- privacy rights

-- Deletes everything that can lead back to the person: health rows, the identity and the
-- link between them. Records a withdrawal for every consent still active. The consent and
-- audit trails stay, keyed on an id that no longer leads to anyone. Safe to call twice.
create function api.erase_subject(p_subject uuid, p_reason text default 'user_request') returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_counts jsonb;
  v_persons integer := 0;
  v_subjects integer := 0;
begin
  if p_subject is null then
    raise exception 'invalid: subject is required' using errcode = 'P0001';
  end if;
  if p_reason is null or p_reason not in ('user_request', 'withdrawal', 'support', 'retention') then
    raise exception 'invalid: unknown reason' using errcode = 'P0001';
  end if;
  select pg_catalog.jsonb_build_object(
    'intakes', (select pg_catalog.count(*) from health.intakes as i where i.subject_id = p_subject),
    'recommendations', (select pg_catalog.count(*) from health.recommendations as r where r.subject_id = p_subject),
    'handoffs', (select pg_catalog.count(*) from health.handoffs as h where h.subject_id = p_subject))
  into v_counts;

  insert into consent.events (subject_id, kind, action, recipient, surface)
  select latest.subject_id, latest.kind, 'withdrawn', latest.recipient, 'support'
  from (
    select distinct on (e.kind, e.recipient) e.subject_id, e.kind, e.recipient, e.action
    from consent.events as e
    where e.subject_id = p_subject
    order by e.kind, e.recipient, e.id desc
  ) as latest
  where latest.action = 'granted';

  delete from ident.persons as p
  using ident.subject_links as l
  where l.person_id = p.id and l.subject_id = p_subject;
  get diagnostics v_persons = row_count;
  delete from health.subjects as s where s.id = p_subject;
  get diagnostics v_subjects = row_count;

  v_counts := v_counts || pg_catalog.jsonb_build_object('persons', v_persons, 'subjects', v_subjects, 'reason', p_reason);
  perform audit.record('erase', null, null, null, p_subject, v_counts);
  return v_counts;
end
$$;

-- Everything we hold for one subject, for an access request. Encrypted fields come back as
-- base64 with their key ids, for the app to decrypt before it hands the copy to the person.
create function api.export_subject(p_subject uuid) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_out jsonb;
begin
  perform health.require_subject(p_subject);
  select pg_catalog.jsonb_build_object(
    'subject_id', p_subject,
    'exported_at', pg_catalog.now(),
    'identity', (
      select pg_catalog.jsonb_build_object('email', p.email, 'created_at', p.created_at)
      from ident.subject_links as l join ident.persons as p on p.id = l.person_id
      where l.subject_id = p_subject),
    'intakes', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', i.id, 'schema_version', i.schema_version, 'key_id', i.key_id,
        'answers_ciphertext_base64', pg_catalog.encode(i.answers_ciphertext, 'base64'),
        'created_at', i.created_at, 'expires_at', i.expires_at) order by i.created_at)
      from health.intakes as i where i.subject_id = p_subject), '[]'::jsonb),
    'recommendations', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', r.id, 'offer', r.offer, 'partner', r.partner, 'engine_version', r.engine_version, 'key_id', r.key_id,
        'detail_ciphertext_base64', pg_catalog.encode(r.detail_ciphertext, 'base64'),
        'created_at', r.created_at, 'expires_at', r.expires_at) order by r.created_at)
      from health.recommendations as r where r.subject_id = p_subject), '[]'::jsonb),
    'handoffs', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', h.id, 'offer', h.offer, 'partner', h.partner, 'status', h.status,
        'shares_health', h.shares_health, 'remind_consent', h.remind_consent, 'rx_key_id', h.rx_key_id,
        'rx_id_ciphertext_base64', pg_catalog.encode(h.rx_id_ciphertext, 'base64'),
        'created_at', h.created_at, 'opened_at', h.opened_at, 'completed_at', h.completed_at,
        'reminded_at', h.reminded_at, 'expires_at', h.expires_at) order by h.created_at)
      from health.handoffs as h where h.subject_id = p_subject), '[]'::jsonb),
    'consent_events', coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind', e.kind, 'action', e.action, 'recipient', e.recipient, 'policy_version', v.version,
        'surface', e.surface, 'created_at', e.created_at) order by e.id)
      from consent.events as e left join consent.policy_versions as v on v.id = e.policy_version_id
      where e.subject_id = p_subject), '[]'::jsonb))
  into v_out;
  perform audit.record('export', null, null, null, p_subject);
  return v_out;
end
$$;

create function api.open_privacy_request(p_kind text, p_subject uuid default null) returns uuid
language sql
security definer
set search_path = ''
as $$
  insert into ops.privacy_requests (kind, subject_id, due_at)
  values (p_kind, p_subject, pg_catalog.now() + pg_catalog.make_interval(days => ops.setting('privacy_request_due_days')))
  returning id;
$$;

create function api.close_privacy_request(p_id uuid, p_status text, p_handled_by text) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status is null or p_status not in ('done', 'refused') then
    raise exception 'invalid: status must be done or refused' using errcode = 'P0001';
  end if;
  update ops.privacy_requests as q
  set status = p_status, completed_at = pg_catalog.now(), handled_by = p_handled_by
  where q.id = p_id and q.status = 'open';
  if not found then
    raise exception 'not_found: open privacy request' using errcode = 'P0002';
  end if;
end
$$;

-- ---------------------------------------------------------------- jobs

-- The one place where identity and health data meet outside a person's own request: the
-- reminder job needs an email for a handoff. Every row handed out is written to the audit trail.
create function jobs.due_reminders(p_limit integer default 100)
returns table (handoff_id text, email text, partner text, offer text, handoff_created_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
begin
  for v_row in
    select h.id, p.email as person_email, h.partner as partner_id, h.offer as offer_id, h.created_at, h.subject_id
    from health.handoffs as h
    join ident.subject_links as l on l.subject_id = h.subject_id
    join ident.persons as p on p.id = l.person_id
    where h.remind_consent
      and h.rx_id_ciphertext is null
      and h.reminded_at is null
      and h.expires_at > pg_catalog.now()
      and h.created_at <= pg_catalog.now() - pg_catalog.make_interval(hours => ops.setting('reminder_delay_hours'))
      and consent.is_active(h.subject_id, 'reminder_email')
    order by h.created_at
    limit greatest(1, least(coalesce(p_limit, 100), 1000))
  loop
    perform audit.record('reminder_read', 'health', 'handoffs', v_row.id, v_row.subject_id);
    handoff_id := v_row.id;
    email := v_row.person_email;
    partner := v_row.partner_id;
    offer := v_row.offer_id;
    handoff_created_at := v_row.created_at;
    return next;
  end loop;
end
$$;

create function jobs.mark_reminded(p_id text, p_via text) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update health.handoffs as h set reminded_at = pg_catalog.now(), reminded_via = p_via
  where h.id = p_id and h.reminded_at is null;
  if not found then
    raise exception 'not_found: handoff waiting for a reminder' using errcode = 'P0002';
  end if;
end
$$;

-- The retention purge. Deletes what has passed its expiry, then subjects with nothing left,
-- then identities whose subject is gone, then consent and audit rows past the record period.
create function jobs.purge_expired() returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_handoffs integer;
  v_recommendations integer;
  v_intakes integer;
  v_subjects integer;
  v_persons integer;
  v_consent integer;
  v_audit integer;
  v_record_cutoff timestamptz := pg_catalog.now() - pg_catalog.make_interval(days => ops.setting('record_retention_days'));
  v_subject_cutoff timestamptz := pg_catalog.now() - pg_catalog.make_interval(days => ops.setting('intake_retention_days'));
  v_counts jsonb;
begin
  delete from health.handoffs as h where h.expires_at <= pg_catalog.now();
  get diagnostics v_handoffs = row_count;
  delete from health.recommendations as r where r.expires_at <= pg_catalog.now();
  get diagnostics v_recommendations = row_count;
  delete from health.intakes as i where i.expires_at <= pg_catalog.now();
  get diagnostics v_intakes = row_count;

  delete from health.subjects as s
  where s.created_at <= v_subject_cutoff
    and not exists (select 1 from health.intakes as i where i.subject_id = s.id)
    and not exists (select 1 from health.recommendations as r where r.subject_id = s.id)
    and not exists (select 1 from health.handoffs as h where h.subject_id = s.id);
  get diagnostics v_subjects = row_count;

  delete from ident.persons as p
  using ident.subject_links as l
  where l.person_id = p.id
    and not exists (select 1 from health.subjects as s where s.id = l.subject_id);
  get diagnostics v_persons = row_count;

  delete from consent.events as e where e.created_at <= v_record_cutoff;
  get diagnostics v_consent = row_count;
  delete from audit.events as a where a.at <= v_record_cutoff;
  get diagnostics v_audit = row_count;

  v_counts := pg_catalog.jsonb_build_object(
    'handoffs', v_handoffs, 'recommendations', v_recommendations, 'intakes', v_intakes,
    'subjects', v_subjects, 'persons', v_persons, 'consent_events', v_consent, 'audit_events', v_audit);
  insert into ops.purge_runs (counts) values (v_counts);
  perform audit.record('purge', null, null, null, null, v_counts);
  return v_counts;
end
$$;
