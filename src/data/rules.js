"use strict";
/* Coverage rules. Each quirk is one row, never code.
   scope:   fields that must match the user. Empty or missing = applies to everyone. Arrays match any.
   effect:  allow | block | require | set_price
            allow     -> covered on `channel` (plan or bridge) at `copayUsd` (null = set by the plan)
            block     -> not covered
            require   -> unknown until the user supplies `fact`; `hint` tells them how to find out
            set_price -> overrides an offer's monthly drug price (scope.offer or scope.partner)
   from/to: dates the rule is in force (inclusive). Expired rules drop out on their own.
   The most specific matching rule wins per product. Ties go to the newest `verified`, then id. */

const WEIGHT_BRANDS = ["foundayo", "wegovy-pen", "wegovy-pill", "zepbound"];
const DIABETES_BRANDS = ["ozempic-pen", "ozempic-pill", "mounjaro"];

module.exports = [
  /* Employer plans */
  { id: "R10", scope: { payer: "employer_sf", carrier: "caremark", planCoverage: "yes", goal: "weight", product: WEIGHT_BRANDS }, effect: "allow", channel: "plan", copayUsd: 25,
    text: "Self-funded plan on CVS Caremark that covers weight loss GLP-1s; savings card brings the copay to about $25.", source: "carrier-policies", verified: "2026-12-11" },
  { id: "R11", scope: { payer: ["employer_sf", "employer_fi"], planCoverage: "no", goal: "weight" }, effect: "block",
    text: "You said your employer plan does not cover GLP-1s for weight loss.", source: "demo-assumption", verified: "2026-12-12" },
  { id: "R12", scope: { payer: ["employer_sf", "employer_fi"], goal: "weight" }, effect: "require", fact: "planCoverage",
    hint: "Ask HR or your benefits portal whether your plan covers GLP-1 drugs for weight loss.", text: "Employer plans decide weight loss coverage plan by plan.", source: "carrier-policies", verified: "2026-12-11" },
  { id: "R13", scope: { payer: "employer_fi", carrier: "kaiser", goal: "weight" }, effect: "require", fact: "planCoverage",
    hint: "Ask Kaiser whether your employer added the weight loss drug rider.", text: "Kaiser covers weight loss GLP-1s only when the employer buys a rider.", source: "carrier-policies", verified: "2026-12-11" },
  { id: "R15", scope: { payer: ["employer_sf", "employer_fi"], planCoverage: "yes", goal: "weight", product: WEIGHT_BRANDS }, effect: "allow", channel: "plan", copayUsd: null,
    text: "You said your plan covers weight loss GLP-1s. Your copay depends on the plan.", source: "demo-assumption", verified: "2026-12-12" },
  { id: "R20", scope: { payer: "employer_fi", carrier: "bcbsma", employerSize: "under100", goal: "weight" }, effect: "block",
    text: "BCBS Massachusetts small group plans exclude weight loss GLP-1s.", source: "carrier-policies", verified: "2026-12-11" },
  { id: "R21", scope: { payer: "employer_fi", carrier: "bcbsmi", goal: "weight" }, effect: "block",
    text: "BCBS Michigan fully insured plans dropped weight loss GLP-1 coverage.", source: "carrier-policies", verified: "2026-12-11" },

  /* Marketplace: generic rows. Live or snapshot rows from the CMS API are more specific and win. */
  { id: "R30", scope: { payer: "marketplace", goal: "weight" }, effect: "require", fact: "issuer",
    hint: "Check your plan's drug list on HealthCare.gov or tell us your insurer.", text: "Marketplace coverage depends on the plan.", source: "mktapi", verified: "2026-12-11" },

  /* Medicare */
  { id: "R40", scope: { payer: "medicare", goal: "weight", product: WEIGHT_BRANDS }, effect: "allow", channel: "bridge", copayUsd: 50, to: "2027-12-31",
    text: "Medicare GLP-1 Bridge: eligible Part D members pay $50 per 30 day supply. The pilot ends December 2027.", source: "cms-bridge", verified: "2026-12-11" },
  { id: "R42", scope: { payer: "medicare", partD2026Filled: "yes", goal: "weight", product: WEIGHT_BRANDS }, effect: "block", from: "2026-01-01", to: "2026-12-31",
    text: "You already filled a GLP-1 through Part D this year, so the Bridge is closed to you until next year.", source: "cms-bridge", verified: "2026-12-11" },

  /* Medicaid */
  { id: "R50", scope: { payer: "medicaid", goal: "diabetes", product: DIABETES_BRANDS }, effect: "allow", channel: "plan", copayUsd: null,
    text: "Medicaid covers GLP-1s for type 2 diabetes. The state sets the copay.", source: "state-medicaid", verified: "2026-12-11" },
  { id: "R51", scope: { payer: "medicaid", state: "PA", goal: "weight" }, effect: "block", from: "2026-01-01",
    text: "Pennsylvania Medicaid ended weight loss GLP-1 coverage in January 2026.", source: "state-medicaid", verified: "2026-12-11" },
  { id: "R52", scope: { payer: "medicaid", state: "CA", goal: "weight" }, effect: "block", from: "2026-01-01",
    text: "Medi-Cal ended weight loss GLP-1 coverage in January 2026.", source: "state-medicaid", verified: "2026-12-11" },
  { id: "R53", scope: { payer: "medicaid", goal: "weight" }, effect: "require", fact: "medicaidWeightCoverage",
    hint: "Weight loss coverage varies by state. Ask your state Medicaid plan.", text: "Medicaid weight loss coverage is set state by state.", source: "state-medicaid", verified: "2026-12-11" },

  /* Military */
  { id: "R60", scope: { payer: "tricare_prime", goal: "weight", product: ["wegovy-pen", "zepbound"] }, effect: "allow", channel: "plan", copayUsd: null,
    text: "TRICARE Prime covers Wegovy pen and Zepbound with prior authorization.", source: "tricare", verified: "2026-12-11" },
  { id: "R62", scope: { payer: "tricare_tfl", goal: "weight" }, effect: "block",
    text: "TRICARE For Life does not cover weight loss GLP-1s.", source: "tricare", verified: "2026-12-11" },

  /* Federal employees */
  { id: "R70", scope: { payer: "fehb", carrier: "fep", goal: "weight", product: ["wegovy-pen"] }, effect: "allow", channel: "plan", copayUsd: null,
    text: "BCBS FEP covers Wegovy pen with prior authorization.", source: "carrier-policies", verified: "2026-12-11" },
  { id: "R71", scope: { payer: "fehb", goal: "weight" }, effect: "require", fact: "planCoverage",
    hint: "Check your FEHB plan's drug list.", text: "FEHB plans set their own weight loss coverage.", source: "carrier-policies", verified: "2026-12-11" },

  /* Diabetes on any insured plan without a specific row */
  { id: "R90", scope: { payer: ["employer_sf", "employer_fi", "marketplace", "medicare", "medicaid", "tricare_prime", "tricare_tfl", "fehb"], goal: "diabetes" }, effect: "require", fact: "planCoverage",
    hint: "Most plans cover GLP-1s for type 2 diabetes. Check your plan's drug list.", text: "Diabetes coverage is common but plan specific.", source: "carrier-policies", verified: "2026-12-11" }
];

module.exports.WEIGHT_BRANDS = WEIGHT_BRANDS;
module.exports.DIABETES_BRANDS = DIABETES_BRANDS;
