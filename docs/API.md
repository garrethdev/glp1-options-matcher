# HTTP API

Base URL in development: `http://127.0.0.1:8080`. Every body in and out is JSON. Every response carries `Cache-Control: no-store` and these security headers:

- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: no-referrer`
- `X-Frame-Options: DENY`
- a strict `Content-Security-Policy`

There is no auth or rate limiting. Put a gateway in front before exposing it.

| Method | Path | What it does |
|---|---|---|
| GET | `/v1/health` | Is the service up, and which store, partner mode and marketplace source it uses |
| GET | `/v1/meta` | The closed lists a form needs: payers, goals, preferences, states, carriers, recommendable partners |
| POST | `/v1/match` | Profile in, one recommendation out |
| POST | `/v1/handoffs` | Start a handoff to the recommended partner |
| GET | `/v1/handoffs/:id` | Read a handoff |
| GET | `/go/:id` | Redirect to the partner (affiliate link, allowed prefill only) |
| POST | `/v1/handoffs/:id/prescription` | Save the prescription or order ID the partner emailed |
| POST | `/v1/reminders/run` | Send due reminder emails now (needs `x-admin-token`) |

Anything else under `/` is served from `web/`.

## GET /v1/health

```json
{ "ok": true, "store": "memory", "partnerMode": "mock", "marketplace": "snapshot" }
```

- `store` is `file` or `memory`.
- `marketplace` is `snapshot` or `live with snapshot fallback`.

## GET /v1/meta

```json
{
  "payers": ["none", "employer_sf", "employer_fi", "marketplace", "medicare", "medicaid", "tricare_prime", "tricare_tfl", "fehb"],
  "goals": ["weight", "diabetes"],
  "formPrefs": ["any", "injection", "pill"],
  "drugPrefs": ["any", "semaglutide", "tirzepatide", "orforglipron"],
  "states": ["AL", "AK", "..."],
  "carriers": ["caremark", "express_scripts", "optumrx", "kaiser", "bcbsma", "bcbsmi", "uhc", "aetna", "cigna", "fep", "other"],
  "partners": [{ "id": "noom-med", "name": "Noom Med" }, "..."]
}
```

## POST /v1/match

### Request: the profile

Only `state`, `payer` and `goal` are required. Unknown fields are rejected.

| Field | Type | Allowed | Default | Notes |
|---|---|---|---|---|
| `state` | string | US state code or DC | required | Case insensitive |
| `zip` | string | 5 digits | | Picks the marketplace county |
| `payer` | string | see `/v1/meta` | required | `none` means paying cash |
| `goal` | string | `weight`, `diabetes` | required | |
| `carrier` | string | see `/v1/meta` | | Employer and federal plans only |
| `issuer` | string | 1 to 80 characters | | Marketplace plans only |
| `planCoverage` | string | `yes`, `no`, `unknown` | `unknown` | Does the plan cover GLP-1s for weight loss |
| `employerSize` | string | `under100`, `100plus`, `unknown` | `unknown` | |
| `partD2026Filled` | string | `yes`, `no`, `unknown` | `unknown` | Medicare: already filled a GLP-1 through Part D this year |
| `formPref` | string | `any`, `injection`, `pill` | `any` | |
| `drugPref` | string | `any`, `semaglutide`, `tirzepatide`, `orforglipron` | `any` | |
| `compounded` | boolean | | `false` | Open to compounded medication |
| `prepayOk` | boolean | | `false` | Fine paying several months at once |
| `budgetUsd` | number | 0 to 5000 | | Monthly |
| `heightIn` | number | 48 to 96 | | Send with `weightLb` |
| `weightLb` | number | 70 to 800 | | Send with `heightIn` |
| `age` | integer | 0 to 120 | | Under 18 stops with `under_age`; also sent to the live marketplace API |
| `incomeUsd` | number | 0 to 10,000,000 | | Sent to the live marketplace API for plan search; no rule uses it |
| `pregnant` | boolean | | `false` | Stops with `see_doctor` |
| `thyroidCancerHistory` | boolean | | `false` | Medullary thyroid cancer or MEN 2, personal or family. Stops with `see_doctor` |
| `date` | string | `YYYY-MM-DD` | today | Evaluate prices and rules as of this day |

### Response

Example request: `{"state":"AZ","payer":"medicare","goal":"weight","heightIn":70,"weightLb":230,"date":"2026-12-12"}`

```json
{
  "asOf": "2026-12-12",
  "disclosure": "We may earn a commission if you sign up through our link. ...",
  "coverageSource": "static",
  "coverageNote": null,
  "status": "recommended",
  "message": null,
  "qualify": { "band": "likely", "message": "Based on your height and weight, you are likely to qualify." },
  "recommendation": {
    "partner": { "id": "noom-med", "name": "Noom Med" },
    "offer": { "id": "noom-foundayo" },
    "drug": { "productId": "foundayo", "brand": "Foundayo", "molecule": "orforglipron", "form": "pill", "type": "brand" },
    "price": {
      "known": true, "route": "bridge", "drugMonthlyUsd": 50,
      "firstMonthUsd": 89, "monthlyUsd": 149, "upfrontFeeUsd": 39,
      "billedUpfrontUsd": null, "commitMonths": 1, "yearCostUsd": 1728, "copayEstimated": false
    },
    "coverage": { "status": "covered", "ruleId": "R40", "hint": null },
    "notes": ["Price uses the Medicare GLP-1 Bridge copay of $50 for the drug. ...", "..."],
    "handoff": { "checklist": ["Create an account with your email", "..."], "prefillSupported": false, "rxIdExample": "RX-12345" }
  },
  "cheaperOptions": ["Medicare may cover Foundayo, Wegovy pen, Wegovy pill or Zepbound for about $50 a month at your own pharmacy."],
  "coverage": [{ "product": "foundayo", "brand": "Foundayo", "status": "covered", "channel": "bridge", "copayUsd": 50, "ruleId": "R40", "text": "..." }],
  "considered": [{ "offer": "noom-foundayo", "partner": "noom-med", "monthlyUsd": 149, "yearCostUsd": 1728, "route": "bridge" }],
  "excluded": [{ "offer": "shed-comp-sema", "partner": "shed", "reason": "compounded_not_wanted" }],
  "trace": { "coverageRules": ["R40"], "offerRules": [] }
}
```

| Field | Meaning |
|---|---|
| `status` | `recommended`, `no_match`, `see_doctor`, `under_age`, `unlikely_to_qualify` |
| `message` | Plain sentence for the person when there is no recommendation |
| `qualify.band` | `likely` (BMI 30+), `may` (27 to 29.99), `unlikely` (under 27), `skipped` (no height or weight), `not_needed` (diabetes) |
| `coverageSource` | `live`, `snapshot` or `static`: where the marketplace coverage came from |
| `coverageNote` | Why it fell back, when it did |
| `recommendation.price.route` | `cash`, `plan` or `bridge` |
| `recommendation.price.firstMonthUsd` | Drug plus fees in month one |
| `recommendation.price.monthlyUsd` | Drug plus fees after month one |
| `recommendation.price.upfrontFeeUsd` | Non-drug fees due before the first fill (already inside `firstMonthUsd`). `null` = not published |
| `recommendation.price.billedUpfrontUsd` | Drug cost billed at once when the offer needs several months prepaid |
| `recommendation.price.yearCostUsd` | First month + 11 x monthly. The ranking key |
| `recommendation.price.copayEstimated` | True when a plan route copay is unknown and the $25 estimate was used |
| `coverage[]` | One row per brand drug for the goal: `covered`, `blocked`, `unknown` (with `hint`) or `no_plan`, and the rule that decided it |
| `considered[]` | Every offer that passed, cheapest first. The first one is the recommendation |
| `excluded[]` | Every offer that failed, with the first filter it failed |
| `trace` | Rule ids behind the coverage and the pick, for audit |

The `excluded[].reason` codes are listed below. [HOW_IT_WORKS.md](HOW_IT_WORKS.md) gives the order they are checked in.

| Code | Meaning |
|---|---|
| `partner_status` | Partner is excluded |
| `warning_letter` | Partner has an FDA warning letter, or is unchecked while that is not allowed |
| `payout_below_min` | Payout is not more than the floor |
| `outside_dates` | Offer is not in force on `asOf` |
| `state_excluded` | Partner does not serve the state |
| `goal_mismatch` | Product does not treat the goal |
| `compounded_not_wanted` | Compounded and `compounded` is false |
| `form_mismatch` | Pill or injection preference |
| `drug_mismatch` | Drug preference |
| `rule_block` | A rule blocks this partner or offer |
| `price_unknown` | Price not published |
| `over_budget` | Monthly price over `budgetUsd` (the price is included) |
| `needs_prepay` | Needs several months prepaid and `prepayOk` is false |

## POST /v1/handoffs

Request:

```json
{ "offerId": "noom-foundayo", "email": "you@example.com", "remindConsent": true }
```

- `offerId` must be a partner offer. Direct-from-maker rows are refused.
- `email` and `remindConsent` are optional. The email is stored only when `remindConsent` is true.
- No health answers are accepted or stored.

Response `201`:

```json
{
  "id": "h_NSM9953KDNRHW88V", "status": "started",
  "partner": { "id": "noom-med", "name": "Noom Med" }, "offer": "noom-foundayo",
  "goUrl": "/go/h_NSM9953KDNRHW88V", "returnUrl": "/?return=h_NSM9953KDNRHW88V",
  "reminder": true, "rxId": null,
  "createdAt": "2026-12-12T19:22:16.539Z", "completedAt": null
}
```

`status` moves `started`, then `opened` (on the first `/go/:id`), then `completed` (once an ID is saved).

## GET /v1/handoffs/:id

Returns the same view. `404 not_found` if the id is unknown.

## GET /go/:id

`302` to the partner. Query parameters are passed through only when the partner's config allows that parameter:

- Real partners allow none yet.
- In mock mode the mock partner allows `state`, `goal` and `drug`.
- Height, weight and other health answers are never passed.

The first visit marks the handoff `opened`.

## POST /v1/handoffs/:id/prescription

```json
{ "rxId": "RX-12345" }
```

The ID is trimmed, uppercased and checked only for shape: 4 to 40 letters, digits and dashes, starting with a letter or digit. The partner is the source of truth. Returns the handoff with `status: "completed"`.

## POST /v1/reminders/run

Header `x-admin-token` must equal `ADMIN_TOKEN`. Otherwise the route answers `404`, so it does not reveal that it exists. The response is `{ "sent": <number> }`. The server also runs this on its own every 15 minutes.

## Errors

Every error has the same shape:

```json
{
  "error": {
    "code": "validation_error",
    "message": "Invalid input: foo is not a known field; state must be a US state code",
    "details": [
      { "field": "foo", "message": "is not a known field" },
      { "field": "state", "message": "must be a US state code" }
    ]
  }
}
```

| Status | Code | When |
|---|---|---|
| 400 | `validation_error` | One or more fields are wrong. `details` lists every one |
| 400 | `bad_json` | Body is not valid JSON |
| 400 | `bad_body` | Body is JSON but not an object (for example `null` or an array) |
| 404 | `not_found` | Unknown route, handoff, or admin route without the token |
| 405 | `method_not_allowed` | Path exists, method does not |
| 413 | `payload_too_large` | Body over `MAX_BODY_BYTES` (16 KB) |
| 500 | `internal_error` | A bug. The message is generic; details go to the log only |

The marketplace API never surfaces as an error: it falls back and says so in `coverageNote`.

## Without a server

`src/browser.js` exposes the same engine as `window.GLP1.matchLocal(profile)` in `web/vendor/matcher.bundle.js`. It returns the same response as `POST /v1/match`, with snapshot marketplace coverage. The web app uses it automatically when `/v1/health` does not answer.

## Command line

```bash
npm run users                                   # 30 sample users, checked against their expected answers
node bin/match.js --json                        # same, as JSON
node bin/match.js --profile '{"state":"ND","zip":"58102","payer":"marketplace","issuer":"Medica","goal":"weight"}'
node bin/match.js --live --profile '{...}'      # use the live marketplace API (needs MARKETPLACE_API_KEY)
```
