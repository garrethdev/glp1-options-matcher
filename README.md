# GLP-1 Options Matcher (demo)

A person answers a few questions once (state, insurance, goal, height and weight, preferences). The service recommends **one** telehealth partner and returns the **drug**, the **monthly price**, the **first month**, and the **upfront fee**. It then guides the handoff: a "what to expect" checklist, their answers ready to copy, the partner opened in a new tab on our affiliate link, and a screen to paste the prescription or order ID when the partner emails it. A reminder email covers anyone who does not come back.

Plain Node. The engine and the demo have no runtime dependency; the optional health data store adds one, the Postgres client `pg`, loaded only when `DATABASE_URL` is set. An LLM never decides anything here: eligibility is deterministic rule rows.

## Docs

- [docs/HOW_IT_WORKS.md](docs/HOW_IT_WORKS.md): one person from the form to the prescription ID, the rule engine, fallbacks, and how to change the data
- [docs/API.md](docs/API.md): every endpoint, field, response and error code
- [docs/CONFIG.md](docs/CONFIG.md): every environment variable, and a going live checklist
- [docs/DATA.md](docs/DATA.md): products, partners, offers, rules and sources, generated from the code with `npm run docs`
- [docs/DATABASE.md](docs/DATABASE.md): the health data store for a Supabase project (schema, access rules, consent, audit, retention), with tests
- [docs/STORED_DATA.md](docs/STORED_DATA.md): sessions, consent, saved answers, email sign in and privacy rights on top of that store. Off until `DATABASE_URL` is set
- [SAMPLE_USERS.md](SAMPLE_USERS.md): 30 sample people and what each one gets

Every code file opens with a comment saying what it does.

## Run it

```bash
npm install          # pg for the optional store, jsdom for the browser flow tests
npm start            # http://127.0.0.1:8080
npm run users        # prints the sample users table, checked against hand-worked answers
npm test             # unit, integration, HTTP and randomized tests (fresh seed each run)
npm run test:e2e     # the web app in a DOM, against the real server, through the mock partner and back
npm run test:mutation  # plants 50 bugs one at a time; the suite must catch every one
npm run docs         # regenerate docs/DATA.md after changing anything in src/data
```

One profile from the command line:

```bash
node bin/match.js --profile '{"state":"ND","zip":"58102","payer":"marketplace","issuer":"Medica","goal":"weight"}'
```

HTTP:

```bash
curl -s localhost:8080/v1/match -H 'Content-Type: application/json' \
  -d '{"state":"AZ","payer":"medicare","goal":"weight","heightIn":70,"weightLb":230}'
```

The web app also works with no server at all: open `web/index.html` from any static host and it runs the same engine in the page (in-browser mode) and keeps handoffs in localStorage.

## How it decides

1. **Validate** the profile. Unknown fields are rejected; every problem is reported at once.
2. **Stop early** for safety answers (pregnancy, medullary thyroid cancer or MEN 2 history, pancreatitis history, eating disorder history), under 18, or a computed BMI under 27 for weight loss. We ask height and weight, never BMI.
3. **Coverage**: for each brand drug that treats the goal, the most specific matching rule decides covered, blocked or unknown. Rules are data rows with four effects only: `allow`, `block`, `require`, `set_price`. Pennsylvania Medicaid is one row (`R51`) and touches nobody else.
4. **Marketplace plans**: the live CMS Marketplace API when `MARKETPLACE_API_KEY` is set, else coverage recorded from the API on 2026-12-11 for eight counties, else the general rules. Any failure falls back and the response says why (`coverageSource`, `coverageNote`).
5. **Partners**: only partners that are shortlisted or candidates, pay **more than** `MIN_PAYOUT_USD` (150), and have no FDA warning letter can be listed. A partner whose letter status is not checked is left out unless `ALLOW_UNCHECKED_WARNING=true`. Payout gates eligibility only; it never touches ranking (a randomized test proves it).
6. **Offers** are filtered by goal, compounded consent, pill or injection, drug, budget, prepay, state exclusions and offer rules, priced on the cheapest route the user's coverage and the partner both allow (plan, Medicare Bridge, or cash), and ranked by the user's first year cost. The response carries the pick and up to two runners up as ready made cards (`options`).
7. **Cheaper options we know about but don't recommend** (the user's own plan at the pharmacy, the Medicare Bridge, buying direct from the maker) are shown as plain information next to the pick.

Every response carries the rule ids behind it (`trace`) and why each other offer was excluded (`excluded`).

## The five recommendable partners (defaults)

| Partner | Status | Reported payout | Notes |
|---|---|---|---|
| Noom Med | shortlist | $160 | Brand pills and Zepbound; bills commercial plans and Medicare |
| Shed | shortlist | $350 | Compounded semaglutide and tirzepatide; brand pen prices not published |
| Yucca Health | shortlist | $400 | Lowest compounded price, needs a 6 month plan |
| TrimRx | shortlist | $100 to $300 | Flat price; payout conflicts between networks |
| Embody | candidate | $150 to $200 | Fifth slot; only clears the floor at the high end; no FDA warning letter found under its brand name |

Fridays, SkinnyRx, MEDVi, DirectMeds and Sprout Health are in the table but excluded (warning letters). Set `PAYOUT_BASIS=low` to score on the low end of each range: TrimRx and Embody drop out.

## Handoff flow

`POST /v1/handoffs` stores only the partner, offer, timestamps, and an email if the user asked for a reminder. No health answers are stored server side. `GET /go/:id` redirects to the partner, passing through only the prefill parameters the partner config allows (none for real partners until each confirms them; state, goal and drug for the mock). The user presses submit on the partner's form themselves, which keeps ID, consent and payment theirs. `POST /v1/handoffs/:id/prescription` saves the ID. Reminders run every 15 minutes: one email, only with consent, only after 24 hours, never after an ID came back. Mail goes to `MAIL_WEBHOOK_URL` (an n8n webhook works), falling back to `DATA_DIR/outbox.jsonl`, then memory.

`PARTNER_MODE=mock` (default) sends users to `web/mock-partner.html`, a fake partner form, so the whole flow can be tested without touching a real telehealth site. `PARTNER_MODE=live` uses the placeholder affiliate links in `src/data/partners.js`.

## Layout

```
src/
  constants.js config.js errors.js matcher.js index.js browser.js
  data/        products, partners, offers, rules, sources, marketplace snapshot, validation, catalog
  engine/      scope (rule matching), coverage, partners, offers, pricing, cheaper, messages, recommend
  profile/     schema (validation), bmi
  providers/marketplace/  CMS client, provider with fallback, snapshot, rule builder
  handoff/     answers, links, rx, store, mailer, reminders, service
  server/      app (router), static
  utils/       dates, money, collections, random, ids, copy, http, logger
web/           index.html app.js styles.css mock-partner.html mock-partner.js vendor/ (generated)
fixtures/users.js   30 sample users with hand-worked answers
bin/match.js        CLI
scripts/            build-web.js (dependency free bundler), mutation.js, gen-docs.js, db-test.sh, app-db-test.sh
supabase/           migrations, tests and rollback for the health data store
docs/               how it works, API, config, data reference, health data store
test/               unit, integration, property (randomized), e2e
```

## Testing

- **Examples**: 30 sample users across every payer type, worked out by hand from the data tables.
- **Randomized** (fresh seed every run, printed for replay with `TEST_SEED`): engine vs an independent reference implementation on real and randomly generated rule sets; invariants on every recommendation; payout never changes the ranking; row order never changes the answer; a rule for another state changes nothing; fuzzed profiles and HTTP bodies only ever give validation errors, never a 500.
- **Mutation**: 50 planted bugs, each must fail the suite.
- **End to end**: the real web app in jsdom against the real server, server mode and in-browser mode, through the mock partner and back with the prescription ID.
- **Database** (`npm run test:db`, needs a local Postgres): the health data store migrations applied to a throwaway database, then 192 checks on access rules, consent gates, the audit trail, retention and erasure. See [docs/DATABASE.md](docs/DATABASE.md).
- **App on the database** (`npm run test:app-db`, needs a local Postgres): the real server against a throwaway database with the real migrations, through every stored data call. See [docs/STORED_DATA.md](docs/STORED_DATA.md).

## Not verified yet

- Every payout and price comes from affiliate listings and third-party pages. None is confirmed at a partner's checkout or by an approved affiliate program.
- The five listed partners were searched by brand name on FDA's own warning letter list on 2026-12-15 and none was found. A letter issued under a different legal company name would be missed, so confirm each partner's legal name. The excluded partners' letters still come from third-party trackers.
- Affiliate links are placeholders. Which form fields each partner can prefill is unknown.
- Plan copays are not known; a covered plan route ranks on a $25 estimate and says so.
- People on Medicare, Medicaid and TRICARE are allowed to pay cash at a partner. That needs confirming per program.
- Diabetes users get no partner pick (no partner offer in the table treats type 2 diabetes); they see their coverage instead.
- Rate limits are in memory and per process, and the match itself needs no sign in. Keep a gateway in front before exposing it.
- The stored data routes have had no legal or security review, and the consent texts are not written.

House style for anything a user reads: no ampersands, no em dashes. A test enforces it.
