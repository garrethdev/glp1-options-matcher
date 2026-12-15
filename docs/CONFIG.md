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

## Going live checklist

These are the settings and data to change before real users:

1. Replace each `affiliateUrl` placeholder in `src/data/partners.js` once the affiliate program approves the account.
2. Confirm which form fields each partner accepts, and list them in its `prefill`.
3. Verify each payout and price at the partner's checkout, and set `verified` on those rows.
4. Confirm each listed partner's legal company name and search FDA's warning letter list for it. The 2026-12-15 check was by brand name only. Keep `ALLOW_UNCHECKED_WARNING=false`.
5. Set `PARTNER_MODE=live`, `PUBLIC_BASE_URL`, `DATA_DIR`, `MAIL_WEBHOOK_URL`, `ADMIN_TOKEN` and `MARKETPLACE_API_KEY`.
6. Put an API gateway with auth and rate limits in front.
