# Put it on a host

The service is one container that stays running. It serves the API and the demo page, checks for due reminders on a timer, and talks to the Supabase project that holds the health data. This page covers Render, because `render.yaml` in the repo root describes the service for it. Any host that runs a Dockerfile works the same way with the same variables.

Nothing here is secret. Secrets are typed into the host's dashboard and never go in the repo.

## What a host has to offer

- Runs a container from the Dockerfile and keeps it running. A serverless host that starts the code per request does not fit: the reminder timer and the rate limits live in the process.
- Sends outbound traffic from known IP ranges, so Supabase's network restrictions can allow only the host.
- A secret store for environment variables.
- A health check on `GET /v1/health`.

## The image

CI builds the image and runs `scripts/image-smoke.sh` against it on every push: it starts on the port the host gives it, answers health and a match, serves the page, runs as a non root user, stops cleanly on a stop signal, and refuses to start with a database and no keys.

To try it on a machine with Docker:

```
docker build -t matcher .
bash scripts/image-smoke.sh matcher
```

## Create the service on Render

1. In Render, New, Blueprint, pick this repo. Render reads `render.yaml` and shows one web service in Virginia, next to the Supabase project in us-east-1.
2. Render asks for each variable marked `sync: false`. Leave them all empty for the first deploy. The service then starts with the health data store off, which proves the container and the address work before any secret exists.
3. Open the service's address. `/v1/health` should say `"ok": true` and `"store": "memory"`.

Deploys follow `main`, and only after the commit's CI checks pass.

## Switch the health data store on

Do the database steps first: [DATABASE.md](DATABASE.md), "Apply to a real project", then set a login password for `matcher_api` and `matcher_jobs`.

Then set these in the service's Environment page.

| Variable | Value |
|---|---|
| `DATABASE_URL` | The session pooler address from Supabase's Connect panel, with the user changed to `matcher_api.<project ref>` and that role's password. Shape: `postgresql://matcher_api.<project ref>:<password>@<pooler host>:5432/postgres` |
| `JOBS_DATABASE_URL` | The same address with `matcher_jobs.<project ref>` and its password |
| `DATABASE_CA_CERT` | The certificate Supabase offers for download under Database, Settings, SSL Configuration. Paste the whole PEM text |
| `HEALTH_DATA_KEY` | `openssl rand -hex 32`. Keep a second copy somewhere else. Without it nobody can read the stored answers |
| `SESSION_SECRET` | `openssl rand -hex 32` |
| `PUBLIC_BASE_URL` | The service's public address, no trailing slash. Links in emails use it |
| `MAIL_WEBHOOK_URL` | Where sign in codes and reminders are POSTed to be mailed. Without it they only reach the outbox file |
| `ALLOWED_ORIGINS` | The app's origin, when the app is not served from this service |

`HEALTH_DATA_KEY_ID`, `DATABASE_SSL`, `PARTNER_MODE` and the proxy settings come from `render.yaml`.

Why the pooler address: Supabase's direct address (`db.<project ref>.supabase.co`) is IPv6 only unless the project has the paid IPv4 add-on. The session pooler answers on IPv4 and keeps a normal session, which is what this service needs. If a custom role cannot log in through the pooler on your project, the fallback is the IPv4 add-on with the direct address.

After saving, the service restarts. `/v1/health` should now say `"store": "postgres"` and `"database": "up"`. With `DATABASE_URL` set and a key missing, the service refuses to start and the log names what is missing.

## Lock the database to the host

1. In Render, open the service, Connect, Outbound, and copy the IP ranges.
2. In Supabase, Database, Settings, Network Restrictions, add each range. From then on only the host and the addresses you add can open a database connection, direct or through the pooler. Supabase's HTTPS APIs are not covered by these restrictions, which is one more reason the seven schemas stay out of the Data API.
3. Check `/v1/health` still says `"database": "up"`.

Render's ranges are shared by every service in the region. Dedicated outbound IPs are a paid Render option when the allow list has to be exclusive to this service.

## Tell the app how many proxies sit in front

The rate limits count requests per caller address. Behind a host's proxy the address comes from the `X-Forwarded-For` header, where each proxy appends the address it saw. A caller can put anything at the start of that header, so the app must read from the right.

1. Deploy with `TRUST_PROXY=true` and `TRUSTED_PROXY_HOPS=0` (the values in `render.yaml`).
2. Make one request from a known address and look at the `X-Forwarded-For` the app received. Count the entries the host added after the caller's own address.
3. Set `TRUSTED_PROXY_HOPS` to the position of the caller's address counted from the right. With one proxy that appends the caller's address, that is `1`.

Until step 3 is done, a caller can dodge the per address limits by forging the header. The five try limit on each email code does not depend on the address and holds either way.

## Custom domain

Add the domain in the service's Settings, then point the DNS record Render shows at it. Render issues the certificate. Set `PUBLIC_BASE_URL` to the new address, and `ALLOWED_ORIGINS` if the app lives on another address.

## If HIPAA applies

That is the lawyer's call ([DATABASE.md](DATABASE.md), step 5). If it does, both hosts need a signed business associate agreement before real data: Supabase on its Team plan with the HIPAA add-on, and Render in a HIPAA enabled workspace, which adds a fee to all usage. Create the service inside that workspace from the start.

## Before real users

The full list is in [CONFIG.md](CONFIG.md), "Going live checklist". The parts that concern the host:

- An edge in front with rate limits. The app's own limits are per process.
- An uptime check on `/v1/health` and an alert when `"database"` is not `"up"`.
- One practice restore of the database, and one practice change of `HEALTH_DATA_KEY` following [STORED_DATA.md](STORED_DATA.md).
