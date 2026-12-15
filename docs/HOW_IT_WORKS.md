# How it works

This is the long version of the README. It follows one person from the form to the prescription ID, then explains the rule engine, the data tables, the fallbacks and how to change things safely.

Related docs:

- [API.md](API.md): every endpoint, field and error code
- [CONFIG.md](CONFIG.md): every environment variable
- [DATA.md](DATA.md): the products, partners, offers, rules and sources tables (generated from the code)
- [../SAMPLE_USERS.md](../SAMPLE_USERS.md): 30 sample people and what each one gets

## The big picture

```mermaid
flowchart LR
  U[Person in the web app] -->|answers| M[POST /v1/match]
  M --> V[Validate profile]
  V --> P[Providers: marketplace live, snapshot, or none]
  P --> E[Engine: pure function]
  E -->|one recommendation| U
  U -->|Continue| H[POST /v1/handoffs]
  H --> G[GET /go/:id]
  G -->|302 to affiliate link| X[Partner site, new tab]
  X -->|person submits the form themselves| X
  X -.->|email with prescription or order ID| U
  U -->|paste ID| R[POST /v1/handoffs/:id/prescription]
  H -.->|no ID after 24h, with consent| Mail[One reminder email]
```

Three layers, each usable on its own:

| Layer | Folder | What it does | Side effects |
|---|---|---|---|
| Engine | `src/engine`, `src/profile`, `src/data` | Decides. Same input, same answer. | None: no clock (unless `date` is missing), no network, no globals |
| Service | `src/matcher.js`, `src/providers`, `src/handoff`, `src/server` | Fetches extra rules, stores handoffs, sends mail, serves HTTP | Network, disk, mail, all with fallbacks |
| Web app | `web/` | The four screens a person sees | Uses the server if it answers, else runs the engine in the page |

An LLM never takes part in any decision. Every outcome comes from rule rows and arithmetic you can read in [DATA.md](DATA.md).

## One person, start to finish

Take Maria: Arizona, on Medicare, weight loss, 5 ft 10 in, 230 lb.

### 1. Intake screen

She fills in state, insurance type, goal, height and weight, and optional preferences (pill or injection, a drug, monthly budget, open to compounded, fine paying months upfront). Four safety boxes ask about pregnancy, a personal or family history of medullary thyroid cancer or MEN 2, pancreatitis, and an eating disorder. We ask height and weight, never BMI.

### 2. Validate (`src/profile/schema.js`)

Every field is checked against a closed list or a range. Unknown fields are rejected so a typo never quietly becomes "not provided". Every problem comes back at once, so the form can mark all bad fields together. Defaults are filled in (for example `planCoverage` becomes `unknown`).

### 3. Providers (`src/matcher.js`, `src/providers/marketplace`)

Only marketplace (ACA) users need this step. The provider tries, in order:

1. The live CMS Marketplace API, if `MARKETPLACE_API_KEY` is set.
2. Coverage recorded from that API on 2026-12-11 for eight counties (`src/data/marketplaceSnapshot.js`).
3. Nothing extra: the general rules in `src/data/rules.js` apply.

It never throws. The response says which one answered (`coverageSource`: live, snapshot or static) and why it fell back (`coverageNote`). What it returns is just more rule rows, in the same shape as the built-in ones, so the engine treats them the same way.

### 4. Safety stops (`src/engine/recommend.js`)

Checked before anything else, in this order:

| Condition | Result `status` |
|---|---|
| Pregnant, or a history of medullary thyroid cancer or MEN 2, pancreatitis, or an eating disorder | `see_doctor` |
| Age under 18 | `under_age` |
| Weight loss goal and BMI under 27 | `unlikely_to_qualify` |

BMI = weight (lb) x 703 / height (in) squared. 30 and up is "likely", 27 to 29.99 is "may" (needs a related condition), under 27 stops. Diabetes users skip the BMI check. Maria's BMI is 33, so she is "likely".

### 5. Coverage (`src/engine/coverage.js`, `src/engine/scope.js`)

For each brand drug that treats her goal (Foundayo, Wegovy pen, Wegovy pill, Zepbound for weight loss), the engine finds every rule whose scope matches her and picks one winner:

1. The rule that sets the **most** scope fields wins (most specific).
2. A tie goes to the rule with the newest `verified` date.
3. Still tied: the lowest id.

Rules outside their `from` and `to` dates (inclusive) are ignored. The winner's effect gives each drug a status:

| Effect | Status | Meaning |
|---|---|---|
| `allow` | covered | Covered on a channel (`plan` or `bridge`) at a copay (null = set by the plan) |
| `block` | blocked | Not covered |
| `require` | unknown | Depends on a fact she has not given; the `hint` says how to find out |
| no rule matched | unknown | Hint: check your plan's drug list |
| (payer is none) | no_plan | Cash payers skip rule matching |

For Maria, rule `R40` (Medicare GLP-1 Bridge) matches all four drugs: covered on the bridge at $50 a month. If she had said she already filled a GLP-1 through Part D in 2026, `R42` would also match. It sets one more scope field, so it wins and blocks the bridge for the rest of the year.

### 6. Partners (`src/engine/partners.js`)

A partner can be recommended only if all three hold:

- status is `shortlist` or `candidate` (not `excluded`)
- no FDA warning letter (`not_checked` is left out by default; it is allowed and flagged only while `ALLOW_UNCHECKED_WARNING` is true)
- payout is **more than** `MIN_PAYOUT_USD` ($150), using the high or low end of the reported range (`PAYOUT_BASIS`)

Payout only decides whether a partner is allowed. It never affects ranking. A randomized test changes payouts at random and checks that the pick never moves.

### 7. Offers (`src/engine/offers.js`, `src/engine/pricing.js`)

Each partner offer (one partner, one product) goes through these filters in order. The first one it fails is recorded as the reason in `excluded`, so "why not X" always has one answer:

| Order | Filter | Reason code |
|---|---|---|
| 1 | Partner is eligible (step 6) | `partner_status`, `warning_letter`, `payout_below_min` |
| 2 | Offer is in date | `outside_dates` |
| 3 | Partner serves her state | `state_excluded` |
| 4 | Product treats her goal | `goal_mismatch` |
| 5 | Compounded only if she said yes | `compounded_not_wanted` |
| 6 | Pill or injection preference | `form_mismatch` |
| 7 | Drug preference | `drug_mismatch` |
| 8 | No rule blocks this partner or offer | `rule_block` |
| 9 | Price is published | `price_unknown` |
| 10 | Monthly price within her budget | `over_budget` |
| 11 | Prepay only if she said yes | `needs_prepay` |

**Route.** Each surviving offer is priced on the cheapest way she can pay:

- `plan` or `bridge`, only when her coverage says the drug is covered on that channel, AND the partner accepts her payer, AND the offer supports that route
- `cash` otherwise

On a plan route with an unknown copay, the engine ranks on a $25 estimate (`PLAN_COPAY_ESTIMATE_USD`) and sets `copayEstimated: true`.

**Price.** Each offer gets these figures:

- first month = drug + fees in month one
- monthly = drug + fees after that
- first year cost = first month + 11 x monthly
- the upfront fee (non-drug fees due before the first fill) is shown, but it is already inside the first month

**Ranking.** Lowest first year cost wins. Ties break on partner id, then offer id.

Maria: Noom Med's offers support the bridge and Noom accepts Medicare, so the drug costs her $50. Noom's membership fee is $39 in month one and $99 after. Foundayo works out to $89 first month, $149 monthly, $1,728 first year. The compounded offers are excluded because she did not opt in, and Shed's brand offers have no published price.

### 8. Cheaper options (`src/engine/cheaper.js`)

Options that are not partners but may cost her less: her own plan at a pharmacy, the Medicare Bridge, buying direct from the maker. These are shown as plain information next to the pick. They are never ranked against partners and never become the recommendation.

### 9. Result screen

She sees one recommendation: partner, drug, price on the route used, upfront fee, coverage status, and short notes (unverified prices, compounded, prepay, copay estimate). She also sees the cheaper options and the affiliate disclosure. Everything she reads comes from `src/engine/messages.js`, so the house style test can check it all in one place.

### 10. What to expect and the handoff (`src/handoff`)

The next screen shows:

- the partner's checklist: account, medical questions, ID upload, accepting their terms herself, paying on their checkout, clinician review, then an email with an ID
- her answers, ready to copy
- an optional email with a checkbox for one reminder

Pressing "Open" does three things:

1. It opens a blank tab straight away, inside the click, so browsers do not treat it as a popup.
2. `POST /v1/handoffs` stores only the partner, the offer, timestamps, and her email if she ticked the reminder box. No health answers are stored on the server.
3. The tab goes to `GET /go/:id`, which redirects to the partner's affiliate link, passing only the prefill parameters the partner allows. Real partners allow none until each confirms its fields. The mock allows state, goal and drug.

If the browser blocks the new tab, a plain link appears instead. She submits the partner's form herself, so ID, consent and payment stay hers.

### 11. Coming back

When the partner emails her a prescription or order ID, she returns (the return link carries her handoff id) and pastes it. `POST /v1/handoffs/:id/prescription` checks only the shape (4 to 40 letters, digits and dashes). The partner is the source of truth.

### 12. Reminder

Every 15 minutes the server looks for handoffs that need one email. A reminder goes out only when all of these hold:

- she ticked the reminder box
- 24 hours have passed
- no ID has come back
- no reminder has been sent before

Mail goes to `MAIL_WEBHOOK_URL` (for example an n8n webhook). If that fails it goes to `DATA_DIR/outbox.jsonl`, and if that fails it stays in memory.

## Fallbacks at a glance

| Piece | First choice | Then | Last |
|---|---|---|---|
| Marketplace coverage | Live CMS API | Recorded snapshot | General rules |
| Handoff storage | File in `DATA_DIR` | Memory if a write fails | |
| Reminder email | Webhook | Outbox file | Memory |
| Web app engine | Server API | Engine bundled in the page, handoffs in localStorage | |
| Opening the partner | New tab | Plain link if the tab is blocked | |

## The web app (`web/`)

`index.html` has four screens: intake, result, what to expect, and return. `app.js` calls `/v1/health` on load:

- If the server answers, the app uses the HTTP API (server mode).
- If not, it runs the same engine from `web/vendor/matcher.bundle.js` and keeps handoffs in localStorage (in-browser mode).

The bundle is built by `scripts/build-web.js`, a small bundler with no dependencies. `npm start` and `npm test` rebuild it. Data is never rendered with `innerHTML`.

`web/mock-partner.html` is a fake partner form used in mock mode and in the end to end tests. It reads the prefill parameters and hands out a fake `RX-` id, so the whole flow can be tested without touching a real telehealth site.

## Changing the data

Everything a business person would want to change lives in `src/data`, one row per fact. After any change:

```bash
npm run docs   # regenerate docs/DATA.md
npm test       # the catalog validator and 76 tests run
```

**Add a coverage quirk** (for example a state Medicaid change). Add one row to `src/data/rules.js`:

```js
{ id: "R54", scope: { payer: "medicaid", state: "NY", goal: "weight" }, effect: "block", from: "2027-01-01",
  text: "New York Medicaid stopped covering weight loss GLP-1s in 2027.", source: "state-medicaid", verified: "2026-12-20" }
```

Because it sets more scope fields than the general Medicaid rule, it wins for New York users only. Give it a source from `src/data/sources.js` (or add one). Use `from` and `to` so it switches on and off by itself.

**Add a partner.** Add a row to `src/data/partners.js` with these fields:

- status, payout range, warning letter status, accepted payers and excluded states
- the affiliate link
- prefill parameters it has confirmed (empty until confirmed)
- the checklist and the prescription ID pattern

Then add one row per product to `src/data/offers.js`. Leave a price `null` when it is not published: the offer is skipped with `price_unknown` rather than guessed.

**Override a price for one state or plan.** Use a `set_price` rule scoped to a partner or offer, with `priceUsd`. It applies to the cash route only.

**Remove a partner.** Set its status to `excluded`. Its rows stay for the record and show up in `excluded` with `partner_status`.

The validator (`src/data/validate.js`) refuses to start the service if a row is malformed: unknown ids, a missing source, a `set_price` without a price or scope, a `require` without a `fact`, bad dates and so on. The error names every problem.

## Tests and how to trust them

| Command | What it proves |
|---|---|
| `npm test` | Unit, integration, HTTP and randomized tests (fresh seed each run, printed for replay with `TEST_SEED`) |
| `npm run users` | The 30 sample people in `fixtures/users.js` match their hand-worked answers |
| `npm run test:e2e` | The real web app in a DOM against the real server, through the mock partner and back, in both modes |
| `npm run test:mutation` | 39 planted bugs, one at a time; the suite must catch each |
| `npm run docs:check` | `docs/DATA.md` matches the data |

The randomized tests compare the engine with a second, separate implementation (`test/helpers/reference.js`) on thousands of random profiles and random rule sets. They also check these invariants:

- payout never changes the pick
- row order never changes the answer
- a rule for another state changes nothing
- fuzzed input only ever gives validation errors, never a crash

## Where each file fits

Every code file starts with a comment saying what it does. The short map:

```
src/
  index.js          wiring: config, store, mailer, providers, server, reminder timer
  matcher.js        validate, ask providers for extra rules, run the engine
  browser.js        the engine entry for the web bundle
  config.js         environment to config, with safe defaults
  constants.js      every closed list the engine accepts or emits
  errors.js         error types with HTTP status and details
  data/             products, partners, offers, rules, sources, marketplace snapshot, validator, catalog builder
  engine/           scope (rule matching), coverage, partners, offers, pricing, cheaper, messages, recommend
  profile/          schema (validation), bmi
  providers/marketplace/  CMS API client, snapshot lookup, rule builder, provider with fallback
  handoff/          answers to copy, partner links, prescription IDs, store, mailer, reminders, service
  server/           router and security headers, static files
  utils/            dates, money, collections, random, ids, copy style check, http, logger
web/                four screen app, mock partner, generated engine bundle
bin/match.js        command line: sample users table or one profile
scripts/            web bundler, mutation tester, docs generator
fixtures/users.js   30 sample people with hand-worked answers
test/               unit, integration, property (randomized), e2e, helpers
```
