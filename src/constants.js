"use strict";
/* Closed vocabularies. Everything the engine accepts or emits is one of these. */

const PAYERS = Object.freeze([
  "none",          // no insurance, paying cash
  "employer_sf",   // self-funded employer plan
  "employer_fi",   // fully insured employer plan
  "marketplace",   // ACA marketplace plan
  "medicare",      // Medicare with Part D
  "medicaid",
  "tricare_prime",
  "tricare_tfl",   // TRICARE For Life
  "fehb"           // federal employee plan
]);

const EMPLOYER_PAYERS = Object.freeze(["employer_sf", "employer_fi"]);
const GOALS = Object.freeze(["weight", "diabetes"]);
const FORMS = Object.freeze(["injection", "pill"]);
const FORM_PREFS = Object.freeze(["any", ...FORMS]);
const MOLECULES = Object.freeze(["semaglutide", "tirzepatide", "orforglipron"]);
const DRUG_PREFS = Object.freeze(["any", ...MOLECULES]);
const YES_NO_UNKNOWN = Object.freeze(["yes", "no", "unknown"]);
const EMPLOYER_SIZES = Object.freeze(["under100", "100plus", "unknown"]);

/* The rule engine has exactly four effects. Adding a fifth turns data back into code. */
const EFFECTS = Object.freeze(["allow", "block", "require", "set_price"]);

/* How a user pays for the drug on a given offer. */
const ROUTES = Object.freeze(["cash", "plan", "bridge"]);

const PARTNER_STATUSES = Object.freeze(["shortlist", "candidate", "excluded"]);
const WARNING_LETTER = Object.freeze(["none_found", "letter", "not_checked"]);

const RESULT_STATUS = Object.freeze({
  RECOMMENDED: "recommended",
  NO_MATCH: "no_match",
  SEE_DOCTOR: "see_doctor",
  UNLIKELY_TO_QUALIFY: "unlikely_to_qualify",
  UNDER_AGE: "under_age"
});

const COVERAGE = Object.freeze({ COVERED: "covered", BLOCKED: "blocked", UNKNOWN: "unknown", NO_PLAN: "no_plan" });

const QUALIFY = Object.freeze({ LIKELY: "likely", MAY: "may", UNLIKELY: "unlikely", SKIPPED: "skipped", NOT_NEEDED: "not_needed" });

/* Scope fields a rule may constrain. An empty field means "applies to everyone". */
const SCOPE_FIELDS = Object.freeze([
  "payer", "state", "county", "carrier", "issuer", "employerSize", "planCoverage",
  "goal", "partD2026Filled", "product", "partner", "offer"
]);

const STATES = Object.freeze([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY",
  "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH",
  "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"
]);

/* Excluded-offer reason codes, so "why not" answers are machine readable. */
const REASONS = Object.freeze({
  PARTNER_STATUS: "partner_status",
  PAYOUT_BELOW_MIN: "payout_below_min",
  WARNING_LETTER: "warning_letter",
  STATE_EXCLUDED: "state_excluded",
  DATE: "outside_dates",
  GOAL: "goal_mismatch",
  COMPOUNDED: "compounded_not_wanted",
  FORM: "form_mismatch",
  DRUG: "drug_mismatch",
  PRICE_UNKNOWN: "price_unknown",
  BUDGET: "over_budget",
  PREPAY: "needs_prepay",
  RULE_BLOCK: "rule_block",
  NOT_PARTNER: "not_partner"
});

module.exports = {
  PAYERS, EMPLOYER_PAYERS, GOALS, FORMS, FORM_PREFS, MOLECULES, DRUG_PREFS, YES_NO_UNKNOWN, EMPLOYER_SIZES,
  EFFECTS, ROUTES, PARTNER_STATUSES, WARNING_LETTER, RESULT_STATUS, COVERAGE, QUALIFY, SCOPE_FIELDS, STATES, REASONS
};
