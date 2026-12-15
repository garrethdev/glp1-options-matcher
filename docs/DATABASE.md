# Health data store

The database layer for the day the matcher keeps a person's answers on a server. It is a set of Postgres migrations for a Supabase project, with tests that run against a throwaway database.

**Status: wired in, off by default.** The app uses this store only when `DATABASE_URL` is set ([STORED_DATA.md](STORED_DATA.md)). Without it the app keeps handoffs in a file or in memory and stores no health answers. Applying the migrations to a real project and pointing the app at it are separate steps, listed at the end.

Related docs:

- [HOW_IT_WORKS.md](HOW_IT_WORKS.md): the flow these tables will hold
- [CONFIG.md](CONFIG.md): environment variables and the going live checklist

## What it protects, in one table

| Need | How it is met | Where |
|---|---|---|
| Identity kept apart from health answers | Email lives only in schema `ident`. Health rows are keyed on a random subject id. One bridge table links the two, with no foreign key across | `ident.subject_links` |
| Answers unreadable in the database | The app encrypts answers and prescription ids before sending them. The database stores ciphertext and a key id, and rejects anything that is not in the envelope format | `health.intakes`, `health.handoffs` |
| No direct table access | Row level security on every table, no rights for `anon`, `authenticated` or `service_role`, no schema exposed through the Data API. The app can only call functions | `api.*` |
| Consent before collection | Saving answers, a recommendation or a handoff is refused without consent to collect on record | `api.save_intake` and friends |
| Separate consent before sharing | A handoff that passes any answer to a partner is refused without consent to share with that partner by name | `api.create_handoff` |
| Proof of consent | Every grant and withdrawal is a row that cannot be changed, tied to the hash of the policy text that was shown | `consent.events`, `consent.policy_versions` |
| Audit trail | Every insert, update, delete and read of personal data is logged with the acting role, the row key and the subject. Values are never logged. Rows cannot be changed | `audit.events` |
| Retention | Answers expire after 90 days, handoffs and recommendations after 365 days, consent and audit rows after 6 years. A daily job deletes what is past its date | `jobs.purge_expired`, `ops.settings` |
| Deletion and access requests | One call erases a person. One call exports everything held for them. Requests are tracked against a 45 day deadline | `api.erase_subject`, `api.export_subject`, `ops.privacy_requests` |
| Withdrawal | Taking back consent to collect deletes the person's health rows in the same transaction | `api.withdraw_consent` |

The retention numbers are defaults chosen for the first version. They are settings, not code, and legal review should confirm them before real data is stored.

## Layout

```
supabase/
  migrations/     seven files, applied in order
  tests/          psql scripts with asserts, one topic per file
  tests/support/  test only helpers and a bootstrap that mimics Supabase roles
  rollback/       backs everything out (test databases, or before real data exists)
scripts/db-test.sh  applies the migrations to a throwaway database and runs the tests
```

Seven schemas:

| Schema | Holds | Who reads it |
|---|---|---|
| `ident` | `persons` (email, optional Auth user id), `subject_links` | Functions only |
| `health` | `subjects`, `intakes`, `recommendations`, `handoffs` | Functions only |
| `consent` | `policy_versions`, `events` | Functions, and the auditor role (read) |
| `audit` | `events` | The auditor role (read) |
| `ops` | `settings`, `privacy_requests`, `purge_runs` | Support and auditor roles (read) |
| `api` | Functions for the app server | `matcher_api` (execute) |
| `jobs` | Functions for scheduled work | `matcher_jobs` (execute) |

## Roles and keys

Four roles are created with no password and no login. None can read a health or identity table.

| Role | Can do | Cannot do |
|---|---|---|
| `matcher_api` | Execute functions in `api` | Touch any table, run jobs |
| `matcher_jobs` | Execute functions in `jobs` (reminders, purge) | Touch any table, call `api` |
| `matcher_support` | Read privacy requests, purge runs, settings | See health answers, identity or the audit trail |
| `matcher_auditor` | Read the audit trail, consent trail and ops tables | See health answers or identity, change anything |

How secrets are held:

- **No password is in this repo.** At apply time, give `matcher_api` and `matcher_jobs` a login and a long random password in the SQL editor, and store each in the host's secret manager for the app and the job runner. Rotate by setting a new password.
- **The Supabase service role key is not used.** It has no rights in these schemas, so a leaked service key reads nothing here. The same goes for the anon key.
- **The encryption key never reaches the database.** The app holds it as a secret (`HEALTH_DATA_KEY`, 32 random bytes) with a short id (`HEALTH_DATA_KEY_ID`, for example `k1`). To rotate, add a new key under a new id, write with the new one, and keep the old one for reads until the rows written with it have expired.
- **Humans use their own named logins** that are members of `matcher_support` or `matcher_auditor`, never the owner login.

## The envelope

Every encrypted field is one `bytea` in this shape, which the tables check:

```
byte 0        version, always 0x01
bytes 1..12   nonce (random, never reused with the same key)
bytes 13..n   AES-256-GCM ciphertext of the UTF-8 JSON value
last 16       GCM tag
```

Use the subject id as additional authenticated data so a row copied to another subject fails to decrypt. Node's built in `crypto` does all of this, so encryption adds no dependency (`src/security/envelope.js`).

## What the app calls

The app server connects as `matcher_api` and calls only these. Every function runs as security definer with an empty `search_path`.

| Function | What it does |
|---|---|
| `api.create_subject()` | New random subject id. Store it in the session |
| `api.attach_identity(subject, email, auth_user_id)` | Ties a verified email to the subject |
| `api.find_subject(email, auth_user_id)` | Subject for a signed in person |
| `api.record_consent(subject, kind, policy_version, recipient, surface, evidence)` | Kinds: `collect_health`, `share_health` (needs the partner id as recipient), `reminder_email`, `marketing_email` |
| `api.withdraw_consent(subject, kind, recipient, surface)` | Records the withdrawal and acts on it |
| `api.save_intake(subject, ciphertext, key_id, schema_version)` | Saves the answers. Replaces the previous intake |
| `api.get_intake(subject)` | Current intake, logged as a read |
| `api.save_recommendation(subject, engine_version, offer, partner, intake, detail, key_id)` | What the engine returned |
| `api.create_handoff(id, subject, offer, partner, recommendation, remind_consent, shares_health)` | Same id format as today (`h_` plus 16 characters) |
| `api.get_handoff(id)`, `api.mark_handoff_opened(id)`, `api.add_prescription(id, ciphertext, key_id)` | The handoff lifecycle |
| `api.erase_subject(subject, reason)`, `api.export_subject(subject)` | Deletion and access requests |
| `api.open_privacy_request(kind, subject)`, `api.close_privacy_request(id, status, handled_by)` | Request tracking |
| `api.consent_status(subject)` | Policy versions in force, what is active for the subject, and whether an email is on file |
| `api.list_handoffs(subject)` | The subject's own handoffs that have not expired, each logged as a read |

The job runner connects as `matcher_jobs`: `jobs.due_reminders(limit)`, `jobs.mark_reminded(id, via)`, `jobs.purge_expired()`.

Errors start with a fixed word: `not_found`, `invalid`, `consent_required`, `identity_in_use`.

Policy texts are registered by a migration, one row per version in `consent.policy_versions` with the SHA-256 of the exact text shown, so a change of wording always goes through review.

## Run the tests

Needs `psql` and any Postgres 15 or newer you can reach as a superuser. The script creates a database with a random name, applies the migrations as a non superuser owner the way Supabase does, runs every test, rolls back, applies again, and drops the database.

```
PGHOST=localhost PGUSER=postgres npm run test:db
```

Never point it at a real project. CI runs it on Postgres 17 for every push.

What the tests cover:

- `01_posture.sql`: catalog checks only. Row level security everywhere, nothing granted to public or the built in roles, function rights exactly as designed, no foreign key across the identity boundary, guards and audit triggers switched on. It changes nothing, so it can also be run against a live project after applying.
- `02_consent.sql`: every consent gate, and what is refused as malformed
- `03_roles.sql`: acts as each role and tries what it must not be able to do
- `04_audit.sql`: what is logged, that values are not, and that the trail cannot be edited
- `05_retention.sql`: the purge, on backdated rows
- `06_rights.sql`: identity rules, export, erasure, request tracking
- `07_handoffs.sql`: the handoff lifecycle and the reminder job
- `08_app_reads.sql`: consent status and a subject's own handoffs

## Apply to a real project

Do these in order. The first group is host settings that no migration can set.

1. Use a project that holds nothing else. Health data should not share a project, or its keys, with other apps.
2. Turn on SSL enforcement and network restrictions for the database, and require two step sign in for everyone in the organization.
3. Turn on Point in Time Recovery so backups can be restored to any minute, and note the restore steps where the team can find them.
4. Leave the seven schemas out of the Data API's exposed schemas. Do not add any of these tables to a Realtime publication.
5. If a signed business associate agreement with the host is needed, that is a plan level step with the host and comes before any real data.
6. Apply the eight migrations in order (`supabase db push`, or paste them in the SQL editor in order).
7. Read the notices. Parts 3 and 6 say whether `pgaudit` and the daily `pg_cron` purge were set up. Part 8 moves `pgaudit` out of the `public` schema on Supabase, so the security advisor should not list it. If the purge was not scheduled, call `select jobs.purge_expired();` once a day from the job runner.
8. Run `supabase/tests/01_posture.sql` against the project. It must print only `ok` lines.
9. Give `matcher_api` and `matcher_jobs` a login and a password, and store both in the secret manager:

```
alter role matcher_api with login password '<from the secret manager>';
alter role matcher_jobs with login password '<from the secret manager>';
```

10. Register the reviewed policy texts in `consent.policy_versions` with a new migration.

The security advisor will list most tables as "RLS enabled, no policy". That is the design: no policy means no direct access.

## Back out

`supabase/rollback/health_store_down.sql` drops the seven schemas, the purge schedule and the four roles. It deletes all data in them and refuses to run without `-v confirm_drop=health_store`. It is for test databases and for backing out before real data exists. After that point, restore from backup instead.

## Not done here

- **Rate limits at the edge.** The app has its own per process limits ([STORED_DATA.md](STORED_DATA.md)). An edge limit is still item 6 of the going live checklist in [CONFIG.md](CONFIG.md).
- **Policy text.** The consent wording and privacy policy are written and reviewed outside this repo. Only their hashes are stored.
- **Later migrations must keep the lock.** A new function is executable by everyone until it is revoked. End every later migration that adds one with the revoke and grant lines from part 5. The posture test fails if one is missed.
