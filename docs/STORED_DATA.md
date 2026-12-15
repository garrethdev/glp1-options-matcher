# Stored data: sessions, consent, saved answers and privacy rights

This is the part of the server that keeps a person's answers. It is off until you set `DATABASE_URL`. With it off, the server runs exactly as before: the match needs no database, handoffs live in a file or in memory, and every route on this page answers `501 not_configured`.

With it on, the server talks to the health data store described in [DATABASE.md](DATABASE.md), and only through the functions in schema `api` (as role `matcher_api`) and schema `jobs` (as role `matcher_jobs`).

## What it guarantees

- **The match never depends on the database.** `POST /v1/match` and `POST /v1/checkin/match` touch no table. If the database is down they still answer. Routes that need stored data answer `503 store_unavailable`, and `POST /v1/me/match` still returns the result with `saved: null`.
- **Nothing is saved without consent on file.** The database refuses, not just the app. Saving answers needs `collect_health`. Passing answers to a partner needs `share_health` for that partner by name. A reminder needs `reminder_email` and a verified email.
- **Answers, results and prescription IDs are encrypted before they leave the app** (AES-256-GCM, key in the app's secrets, subject id bound in). The database only ever sees ciphertext. A test reads the table and checks.
- **No name is needed.** A person is a random id inside a signed token. An email is optional and only kept once she has proved she owns it with a code.
- **The prescription ID is shown only to the person it belongs to.** Anyone holding a handoff id (the link in the reminder email) can see where the handoff stands and add the ID, but cannot read an ID that is already there.
- **Every request has an id** (`X-Request-Id`). It is written on each audit row the request causes, so a support question can be traced without logging any answer.

## Switch it on

1. Create the Supabase project and apply the migrations ([DATABASE.md](DATABASE.md), "Apply to a real project"). That includes giving `matcher_api` and `matcher_jobs` a login and a password.
2. Register the reviewed policy texts in `consent.policy_versions`. Until a version exists for a kind, consent of that kind cannot be recorded.
3. Set these, all in the host's secret manager:

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Postgres URL that logs in as `matcher_api` |
| `JOBS_DATABASE_URL` | Postgres URL that logs in as `matcher_jobs`. Without it no reminder is sent from the app |
| `HEALTH_DATA_KEY` | 32 random bytes, as 64 hex characters or base64. `openssl rand -hex 32` |
| `HEALTH_DATA_KEY_ID` | A short lower case id for that key, for example `k1` |
| `SESSION_SECRET` | At least 32 characters. `openssl rand -hex 32` |
| `DATABASE_CA_CERT` | The host's CA certificate (PEM text or a file path) when it is not in the system store. Supabase offers it for download in the database settings |
| `ALLOWED_ORIGINS` | The web app's origin, when it is served from a different host than this API |
| `MAIL_WEBHOOK_URL` | Where codes and reminders are sent. Without it they only reach the outbox file |

With `DATABASE_URL` set and any of the key, key id or session secret missing, the server refuses to start.

To change the encryption key: set a new `HEALTH_DATA_KEY` and a new `HEALTH_DATA_KEY_ID`, and move the old pair to `HEALTH_DATA_OLD_KEYS` as `k1:<old key>`. New rows are written with the new key and old rows still open. Drop the old key once the rows written with it have expired (90 days for answers, 365 for handoffs).

Losing `HEALTH_DATA_KEY` means the stored answers and prescription IDs cannot be read by anyone. Keep a copy in a second secret store.

## The calls

Every call below except `POST /v1/session` needs `Authorization: Bearer <token>`.

| Method | Path | What it does |
|---|---|---|
| POST | `/v1/session` | A new person. Returns `{ token, expiresAt }`. The app keeps the token (30 days by default) |
| GET | `/v1/consent` | `{ policies, active, hasEmail }`: the policy version in force for each kind, and what she has agreed to |
| POST | `/v1/consent` | Record a yes: `{ kind, policyVersion, recipient?, surface? }`. `policyVersion` is the version whose text was on screen |
| POST | `/v1/consent/withdraw` | Take a yes back: `{ kind, recipient? }`. Withdrawing `collect_health` deletes her answers, results and handoffs at once |
| POST | `/v1/me/match` | `{ answers }` in the shape of `/v1/checkin/match`. Returns the same result plus `saved: { intakeId, recommendationId }` |
| GET | `/v1/me` | `{ consent, saved, handoffs }`: her saved answers (decrypted) and her open handoffs |
| POST | `/v1/email/start` | `{ email }`. Sends a 6 digit code. Returns `{ challenge, expiresAt }`, never the code |
| POST | `/v1/email/verify` | `{ challenge, code }`. Returns `{ status: "attached" }`, or `{ status: "resumed", session }` when the email already has saved answers |
| GET | `/v1/me/export` | A copy of everything held for her, decrypted. Logged as an access request |
| DELETE | `/v1/me` | Deletes her answers, results, handoffs and email. Logged as a delete request |

Kinds of consent: `collect_health`, `share_health` (needs `recipient`, a listed partner id), `reminder_email`, `marketing_email`. Surfaces: `web`, `ios`, `android`.

Handoffs change in three ways when the store is on:

- `POST /v1/handoffs` needs a session. It takes `{ offerId, remindConsent?, shareAnswers?, recommendationId? }`. It no longer takes an `email`: the reminder goes to the verified one.
- `shareAnswers: true` lets the goal and the drug ride along on the partner link, and needs `share_health` for that partner. Without it only state and ZIP can pass.
- `GET /v1/handoffs/:id` returns `hasPrescription`, and `rxId` only for the signed in owner.

Errors use the same shape as the rest of the API. New codes: `session_required` (401), `session_expired` (401), `consent_required` (403, `details.needs` says which), `identity_in_use` (409), `bad_code` (400), `too_many_tries` (429), `rate_limited` (429, with `Retry-After`), `store_unavailable` (503), `not_configured` (501).

## The flow the app follows

1. First open: `POST /v1/session`, keep the token.
2. Consent screen: `GET /v1/consent` for the versions, show those texts, then `POST /v1/consent` for `collect_health`.
3. Check-in done: `POST /v1/me/match` with the answers. Show `options`.
4. She picks a service: if she wants a reminder, verify her email (`/v1/email/start`, `/v1/email/verify`) and record `reminder_email`. Then `POST /v1/handoffs`, and open `goUrl`.
5. She comes back with the ID: `POST /v1/handoffs/:id/prescription`.
6. Web first, app later: in the app, start a session, verify the same email, and use the `session` from the `resumed` answer. `GET /v1/me` then returns her saved answers, and running the match again gives today's prices.

If she said no to `collect_health`, use `POST /v1/checkin/match` instead of step 3. She still gets her result and nothing is kept.

## Limits

Counted per caller address, in the memory of one server process.

| Variable | Default | Covers |
|---|---|---|
| `RATE_LIMIT_PER_MINUTE` | `120` with the store on, `0` (off) without | Every API route |
| `SESSIONS_PER_HOUR` | `60` | `POST /v1/session` |
| `SENSITIVE_PER_WINDOW` | `10` per 15 minutes | Asking for a code, and checking one. Codes to one address are capped at half of this |
| `TRUST_PROXY` | `false` | Set `true` only behind your own proxy, so the caller address is read from `X-Forwarded-For` |
| `TRUSTED_PROXY_HOPS` | `0` | How many proxies sit in front. Set it on a real host so the limits cannot be dodged with a forged header. See [DEPLOY.md](DEPLOY.md) |

A code is 6 digits, works for 15 minutes, allows 5 wrong tries, and works once.

## Jobs

With `JOBS_DATABASE_URL` set, the server sends due reminders every `REMINDER_INTERVAL_MS` and runs the retention purge every 24 hours. The purge also runs inside the database every day where `pg_cron` is on, so either one alone is enough. A reminder is marked sent only when the mail left through the webhook or was written to the outbox file. If neither worked it stays due.

## What to know before real users

- **Limits and code tries are per process.** With more than one server instance each keeps its own count. Keep the edge limit in front as well.
- **Mail delivery is only as good as `MAIL_WEBHOOK_URL`.** If the webhook is down, codes and reminders go to `DATA_DIR/outbox.jsonl` and nobody receives them until that file is sent on.
- **The policy texts are not in this repo.** The app must show the reviewed text for the version it sends.
- **A session token cannot be revoked one at a time.** Changing `SESSION_SECRET` signs everyone out. Deleting her data makes her token lead nowhere.
- **When she picks up on a second device,** answers saved under the new device's fresh session before she verified her email are left behind and removed by the purge.
- **This has not had a legal or security review.** The compliance blueprint lists the lawyer steps.

## Tests

```
npm test                 # encryption, tokens, limits, cross site rules and both services, with no database
PGHOST=localhost PGUSER=postgres npm run test:app-db   # the whole API against a throwaway Postgres
```

`npm run test:app-db` applies the migrations to a database with a random name, starts the real server against it, and goes through every call on this page: consent gates, ciphertext at rest, the email code, picking up on a second device, reminders, export, delete, the purge, key rotation, and the database being down. CI runs it on Postgres 17 for every push.
