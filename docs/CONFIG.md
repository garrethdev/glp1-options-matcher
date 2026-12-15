# Configuration

Everything is optional: the demo runs with no environment at all. Copy `.env.example` to start. Values are read once at start up in `src/config.js`.

## Server

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `HOST` | `127.0.0.1` | Interface to bind. Use `0.0.0.0` in a container (the Dockerfile does) |
| `PUBLIC_BASE_URL` | empty | Prefix for `goUrl`, `returnUrl` and the link in reminder emails. Set it when the app is not at the root of its host |
| `MAX_BODY_BYTES` | `16384` | Largest request body. Bigger gets `413` |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. Logs are one JSON line per event and never include profile answers |
| `ADMIN_TOKEN` | empty | Enables `POST /v1/reminders/run` with header `x-admin-token`. Empty keeps the route hidden |

## Recommendation rules

| Variable | Default | What it does |
|---|---|---|
| `MIN_PAYOUT_USD` | `150` | A partner must pay **more than** this to be recommended |
| `PAYOUT_BASIS` | `high` | Which end of a reported payout range to trust: `high` or `low`. With `low`, TrimRx and Embody drop out |
| `ALLOW_UNCHECKED_WARNING` | `false` | Partners whose FDA warning letter status is not checked are left out. `true` keeps them, with a note |
| `PLAN_COPAY_ESTIMATE_USD` | `25` | Copay used to rank a covered plan route whose real copay the plan sets. The response says when it was used |

## Marketplace coverage

| Variable | Default | What it does |
|---|---|---|
| `MARKETPLACE_API_KEY` | empty | CMS Marketplace API key. Without it, the recorded snapshot is used. Keys lapse after 60 days |
| `MARKETPLACE_LIVE` | `true` | Set `false` to force the snapshot even with a key |
| `MARKETPLACE_TIMEOUT_MS` | `8000` | Time limit per API call before falling back |

## Handoff and reminders

| Variable | Default | What it does |
|---|---|---|
| `PARTNER_MODE` | `mock` | `mock` sends everyone to `web/mock-partner.html`. `live` sends them to the affiliate links in `src/data/partners.js` (still placeholders) |
| `DATA_DIR` | empty (memory) | Folder for `handoffs.json` and `outbox.jsonl`. If a write fails the service keeps going in memory |
| `REMINDER_AFTER_HOURS` | `24` | How long after a handoff with no ID before the one reminder goes out |
| `REMINDER_INTERVAL_MS` | `900000` | How often the server checks for due reminders (15 minutes) |
| `MAIL_WEBHOOK_URL` | empty | Reminder emails are POSTed here as JSON (`to`, `subject`, `text`), for example to an n8n webhook. Falls back to `DATA_DIR/outbox.jsonl`, then memory |

## Tests

| Variable | Default | What it does |
|---|---|---|
| `TEST_SEED` | random | Replay a randomized test run. Every run prints its seed |
| `TEST_CASES` | `400` | Profiles per randomized test. `npm run test:random` uses 3000 |

## Health data store

Off until `DATABASE_URL` is set. Every variable, the calls it switches on and the limits are in [STORED_DATA.md](STORED_DATA.md).

| Variable | Default | What it does |
|---|---|---|
| `DATABASE_URL` | empty | Postgres URL for role `matcher_api`. Setting it switches the store on and makes the three secrets below required |
| `JOBS_DATABASE_URL` | empty | Postgres URL for role `matcher_jobs`: reminders and the retention purge |
| `DATABASE_SSL` | `true` | Verify the database certificate. `false` only for a database on the same machine |
| `DATABASE_CA_CERT` | empty | CA certificate as PEM text or a file path |
| `HEALTH_DATA_KEY`, `HEALTH_DATA_KEY_ID` | empty | The encryption key (32 bytes, hex or base64) and its short id |
| `HEALTH_DATA_OLD_KEYS` | empty | `id:key` pairs that may still decrypt older rows |
| `SESSION_SECRET` | empty | Signs session tokens and email codes. At least 32 characters |
| `SESSION_TTL_HOURS` | `720` | How long a session token lasts |
| `EMAIL_CODE_TTL_MINUTES` | `15` | How long an email code works |
| `ALLOWED_ORIGINS` | empty | Browser origins allowed to call the API from another host, comma separated |
| `TRUST_PROXY` | `false` | Read the caller address from `X-Forwarded-For`. Only behind your own proxy |
| `TRUSTED_PROXY_HOPS` | `0` | With `TRUST_PROXY`: how many proxies sit in front of the app. The address is taken that many entries from the right of the header, which a caller cannot forge. `0` takes the first entry, which a caller can forge |
| `RATE_LIMIT_PER_MINUTE` | `0`, or `120` with the store on | Requests per caller address per minute on API routes. `0` is off |
| `SESSIONS_PER_HOUR` | `60` | New sessions per caller address |
| `SENSITIVE_PER_WINDOW` | `10` | Email codes asked for or checked per caller address per 15 minutes |

## Going live checklist

These are the settings and data to change before real users:

1. Replace each `affiliateUrl` placeholder in `src/data/partners.js` once the affiliate program approves the account.
2. Confirm which form fields each partner accepts, and list them in its `prefill`.
3. Verify each payout and price at the partner's checkout, and set `verified` on those rows.
4. Confirm each listed partner's legal company name and search FDA's warning letter list for it. The 2026-12-15 check was by brand name only. Keep `ALLOW_UNCHECKED_WARNING=false`.
5. Set `PARTNER_MODE=live`, `PUBLIC_BASE_URL`, `DATA_DIR`, `MAIL_WEBHOOK_URL`, `ADMIN_TOKEN` and `MARKETPLACE_API_KEY`.
6. Put an API gateway with rate limits in front. The in app limits are per process.
7. To keep answers: follow "Switch it on" in [STORED_DATA.md](STORED_DATA.md).
8. To put it on a host: follow [DEPLOY.md](DEPLOY.md).
