-- Health data store, part 2 of 6: tables.
--
-- Health answers and prescription ids are stored only as ciphertext that the app encrypts
-- before it sends them (AES-256-GCM, envelope v1: one version byte 0x01, a 12 byte nonce,
-- the ciphertext, a 16 byte tag). The key never reaches the database. Each row carries the
-- id of the key that encrypted it so keys can be rotated.

-- ---------------------------------------------------------------- ops

create table ops.settings (
  key         text primary key,
  value       integer not null,
  note        text not null,
  updated_at  timestamptz not null default now(),
  constraint settings_known_key check (key in (
    'intake_retention_days', 'handoff_retention_days', 'record_retention_days',
    'privacy_request_due_days', 'reminder_delay_hours')),
  constraint settings_sane_value check (
    case key
      when 'intake_retention_days'    then value between 1 and 730
      when 'handoff_retention_days'   then value between 1 and 1095
      when 'record_retention_days'    then value between 365 and 3650
      when 'privacy_request_due_days' then value between 1 and 45
      when 'reminder_delay_hours'     then value between 1 and 168
    end)
);

insert into ops.settings (key, value, note) values
  ('intake_retention_days',    90,   'Health answers are deleted this many days after they were saved.'),
  ('handoff_retention_days',   365,  'Handoffs, recommendations and prescription ids are deleted after this many days.'),
  ('record_retention_days',    2190, 'Consent events and audit rows are kept this long, then deleted.'),
  ('privacy_request_due_days', 45,   'A privacy request must be answered within this many days.'),
  ('reminder_delay_hours',     24,   'A reminder is due this many hours after a handoff with no prescription id.');

create table ops.privacy_requests (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('access', 'delete', 'withdraw', 'correct')),
  subject_id    uuid,
  status        text not null default 'open' check (status in ('open', 'done', 'refused')),
  received_at   timestamptz not null default now(),
  due_at        timestamptz not null,
  completed_at  timestamptz,
  handled_by    text check (handled_by is null or length(handled_by) <= 80),
  constraint privacy_requests_closed check ((status = 'open') = (completed_at is null))
);
create index privacy_requests_open_due on ops.privacy_requests (due_at) where status = 'open';

create table ops.purge_runs (
  id       bigint generated always as identity primary key,
  ran_at   timestamptz not null default now(),
  counts   jsonb not null
);

-- ---------------------------------------------------------------- ident

create table ident.persons (
  id            uuid primary key default gen_random_uuid(),
  email         text not null unique,
  auth_user_id  uuid unique,
  created_at    timestamptz not null default now(),
  constraint persons_email_shape check (
    email = lower(email) and length(email) <= 254 and email ~ '^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$')
);

-- The only bridge between identity and health data. Deliberately has no foreign key into
-- schema health, so a copy of either schema alone cannot be joined to the other.
create table ident.subject_links (
  person_id   uuid primary key references ident.persons (id) on delete cascade,
  subject_id  uuid not null unique,
  created_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------- health

create table health.subjects (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now()
);

create table health.intakes (
  id                  uuid primary key default gen_random_uuid(),
  subject_id          uuid not null references health.subjects (id) on delete cascade,
  schema_version      integer not null check (schema_version between 1 and 10000),
  answers_ciphertext  bytea not null,
  key_id              text not null check (key_id ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  created_at          timestamptz not null default now(),
  expires_at          timestamptz not null,
  constraint intakes_envelope_v1 check (
    octet_length(answers_ciphertext) between 30 and 16384 and get_byte(answers_ciphertext, 0) = 1),
  constraint intakes_expiry_after_create check (expires_at > created_at)
);
create index intakes_subject_latest on health.intakes (subject_id, created_at desc);
create index intakes_expiry on health.intakes (expires_at);

create table health.recommendations (
  id                 uuid primary key default gen_random_uuid(),
  subject_id         uuid not null references health.subjects (id) on delete cascade,
  intake_id          uuid references health.intakes (id) on delete set null,
  offer              text check (offer is null or offer ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  partner            text check (partner is null or partner ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  engine_version     text not null check (engine_version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  detail_ciphertext  bytea,
  key_id             text check (key_id is null or key_id ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  created_at         timestamptz not null default now(),
  expires_at         timestamptz not null,
  constraint recommendations_envelope_v1 check (
    detail_ciphertext is null
    or (octet_length(detail_ciphertext) between 30 and 16384 and get_byte(detail_ciphertext, 0) = 1)),
  constraint recommendations_key_with_detail check ((detail_ciphertext is null) = (key_id is null)),
  constraint recommendations_offer_with_partner check ((offer is null) = (partner is null))
);
create index recommendations_subject on health.recommendations (subject_id, created_at desc);
create index recommendations_expiry on health.recommendations (expires_at);
create index recommendations_intake on health.recommendations (intake_id);

create table health.handoffs (
  id                 text primary key check (id ~ '^[A-Za-z0-9_]{3,40}$'),
  subject_id         uuid not null references health.subjects (id) on delete cascade,
  recommendation_id  uuid references health.recommendations (id) on delete set null,
  offer              text not null check (offer ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  partner            text not null check (partner ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  status             text not null default 'started' check (status in ('started', 'opened', 'completed')),
  shares_health      boolean not null default false,
  remind_consent     boolean not null default false,
  rx_id_ciphertext   bytea,
  rx_key_id          text check (rx_key_id is null or rx_key_id ~ '^[a-z0-9][a-z0-9._-]{0,31}$'),
  created_at         timestamptz not null default now(),
  opened_at          timestamptz,
  completed_at       timestamptz,
  reminded_at        timestamptz,
  reminded_via       text check (reminded_via is null or reminded_via ~ '^[a-z0-9][a-z0-9_-]{0,31}$'),
  expires_at         timestamptz not null,
  constraint handoffs_rx_envelope_v1 check (
    rx_id_ciphertext is null
    or (octet_length(rx_id_ciphertext) between 30 and 1024 and get_byte(rx_id_ciphertext, 0) = 1)),
  constraint handoffs_rx_key_with_rx check ((rx_id_ciphertext is null) = (rx_key_id is null)),
  constraint handoffs_completed_has_rx check ((status = 'completed') = (rx_id_ciphertext is not null)),
  constraint handoffs_completed_has_time check ((status = 'completed') = (completed_at is not null))
);
create index handoffs_subject on health.handoffs (subject_id);
create index handoffs_expiry on health.handoffs (expires_at);
create index handoffs_recommendation on health.handoffs (recommendation_id);
create index handoffs_reminder_due on health.handoffs (created_at)
  where remind_consent and rx_id_ciphertext is null and reminded_at is null;

-- ---------------------------------------------------------------- consent

create table consent.policy_versions (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('collect_health', 'share_health', 'reminder_email', 'marketing_email')),
  version       text not null check (version ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$'),
  text_sha256   bytea not null check (octet_length(text_sha256) = 32),
  effective_at  timestamptz not null default now(),
  unique (kind, version)
);

-- One row per grant or withdrawal. The current answer is the newest row for a subject, kind
-- and recipient. subject_id has no foreign key on purpose: when a person is erased their
-- health rows and identity go, and the consent trail stays, pointing at an id that no longer
-- leads to anyone.
create table consent.events (
  id                 bigint generated always as identity primary key,
  subject_id         uuid not null,
  kind               text not null check (kind in ('collect_health', 'share_health', 'reminder_email', 'marketing_email')),
  action             text not null check (action in ('granted', 'withdrawn')),
  recipient          text check (recipient is null or recipient ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  policy_version_id  bigint references consent.policy_versions (id),
  surface            text not null default 'web' check (surface in ('web', 'ios', 'android', 'support')),
  evidence           jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now(),
  constraint events_share_names_recipient check ((kind = 'share_health') = (recipient is not null)),
  constraint events_grant_names_policy check (action = 'withdrawn' or policy_version_id is not null),
  constraint events_evidence_small check (jsonb_typeof(evidence) = 'object' and octet_length(evidence::text) <= 2000)
);
create index events_subject_latest on consent.events (subject_id, kind, recipient, id desc);
create index events_policy on consent.events (policy_version_id);

-- ---------------------------------------------------------------- audit

create table audit.events (
  id           bigint generated always as identity primary key,
  at           timestamptz not null default clock_timestamp(),
  actor        text not null,
  action       text not null check (action in (
                 'insert', 'update', 'delete', 'read', 'export', 'erase', 'purge', 'reminder_read')),
  schema_name  text,
  table_name   text,
  row_key      text,
  subject_id   uuid,
  request_id   text check (request_id is null or length(request_id) <= 80),
  detail       jsonb not null default '{}'::jsonb
);
create index audit_events_subject on audit.events (subject_id, at);
create index audit_events_at on audit.events (at);
