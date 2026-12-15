"use strict";
/* Engine tests: rule specificity and tie breaks, each payer path, safety stops, BMI bands, route
   choice, ranking by first year cost, and the excluded reasons. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { defaultCatalog, buildCatalog } = require("../../src/data");
const { recommend } = require("../../src/engine/recommend");
const { ruleApplies, specificity, pickWinner } = require("../../src/engine/scope");
const { evaluateCoverage } = require("../../src/engine/coverage");
const { partnerEligibility, eligiblePartners } = require("../../src/engine/partners");
const { priceOffer } = require("../../src/engine/pricing");
const { parseProfile } = require("../../src/profile/schema");
const { engineConfig } = require("../../src/config");

const catalog = defaultCatalog();
const cfg = engineConfig();
const DATE = "2026-12-12";
const rec = (p, opts = {}) => recommend({ date: DATE, ...p }, opts.catalog || catalog, { cfg: { ...cfg, ...(opts.cfg || {}) }, extraRules: opts.extraRules });

test("scope: empty fields apply to all, arrays match any, dates inclusive", () => {
  const r = { id: "A", scope: { payer: ["medicaid", "medicare"], state: "PA" }, from: "2026-01-01", to: "2026-12-31", verified: "2026-01-01" };
  assert.equal(ruleApplies(r, { payer: "medicaid", state: "PA" }, "2026-01-01"), true);
  assert.equal(ruleApplies(r, { payer: "medicaid", state: "OH" }, "2026-06-01"), false);
  assert.equal(ruleApplies(r, { payer: "medicaid", state: "PA" }, "2027-01-01"), false);
  assert.equal(ruleApplies({ id: "B", scope: {} }, {}, DATE), true);
  assert.equal(ruleApplies({ id: "C", scope: { issuer: "MEDICA" } }, { issuer: "medica" }, DATE), true);
  assert.equal(specificity({ scope: { payer: "x", product: [], state: "PA" } }), 2);
});

test("scope: most specific wins, then newest verified, then lowest id", () => {
  const a = { id: "B", scope: { payer: "x" }, verified: "2026-01-01" };
  const b = { id: "A", scope: { payer: "x" }, verified: "2026-01-01" };
  const c = { id: "C", scope: { payer: "x" }, verified: "2026-06-01" };
  const d = { id: "D", scope: { payer: "x", state: "PA" }, verified: "2020-01-01" };
  assert.equal(pickWinner([a, b]).id, "A");
  assert.equal(pickWinner([b, a]).id, "A");
  assert.equal(pickWinner([a, b, c]).id, "C");
  assert.equal(pickWinner([a, b, c, d]).id, "D");
  assert.equal(pickWinner([]), null);
});

test("Pennsylvania override touches Pennsylvania Medicaid weight loss only", () => {
  const cov = p => evaluateCoverage(parseProfile(p), catalog, { date: DATE });
  assert.ok(cov({ state: "PA", payer: "medicaid", goal: "weight" }).every(c => c.status === "blocked" && c.ruleId === "R51"));
  assert.ok(cov({ state: "OH", payer: "medicaid", goal: "weight" }).every(c => c.status === "unknown" && c.ruleId === "R53"));
  assert.ok(cov({ state: "PA", payer: "medicaid", goal: "diabetes" }).every(c => c.status === "covered" && c.ruleId === "R50"));
  assert.ok(cov({ state: "PA", payer: "medicare", goal: "weight" }).every(c => c.ruleId === "R40"));
  // Before the override took effect, PA fell back to the general rule.
  const early = evaluateCoverage(parseProfile({ state: "PA", payer: "medicaid", goal: "weight" }), catalog, { date: "2025-12-31" });
  assert.ok(early.every(c => c.ruleId === "R53"));
});

test("dated rules lapse on their own: the Bridge ends after 2027", () => {
  assert.equal(rec({ state: "AZ", payer: "medicare", goal: "weight", date: "2027-12-31" }).recommendation.price.route, "bridge");
  assert.equal(rec({ state: "AZ", payer: "medicare", goal: "weight", date: "2028-01-01" }).recommendation.price.route, "cash");
});

test("partner eligibility: payout must be MORE than the floor; letters exclude; unchecked is a switch", () => {
  const byId = catalog.partnerById;
  assert.deepEqual(eligiblePartners(catalog, cfg).sort(), ["embody", "noom-med", "shed", "trimrx", "yucca"]);
  assert.deepEqual(eligiblePartners(catalog, { ...cfg, payoutBasis: "low" }).sort(), ["noom-med", "shed", "yucca"]);
  assert.equal(partnerEligibility(byId.fridays, cfg).reason, "warning_letter");
  assert.equal(partnerEligibility(byId.skinnyrx, cfg).reason, "partner_status");
  const unchecked = { ...byId.embody, warningLetter: { status: "not_checked", date: null } };
  assert.equal(cfg.allowUncheckedWarning, false);
  assert.equal(partnerEligibility(unchecked, cfg).reason, "warning_letter");
  assert.equal(partnerEligibility(unchecked, { ...cfg, allowUncheckedWarning: true }).ok, true);
  assert.equal(partnerEligibility(byId.embody, cfg).ok, true);
  for (const id of ["embody", "noom-med", "shed", "trimrx", "yucca"]) assert.equal(byId[id].warningLetter.source, "fda-warning-letters", id);
  assert.equal(partnerEligibility({ ...byId.shed, payout: { lowUsd: 150, highUsd: 150 } }, cfg).reason, "payout_below_min");
  assert.equal(partnerEligibility({ ...byId.shed, payout: { lowUsd: 151, highUsd: 151 } }, cfg).ok, true);
});

test("pricing: fees, copay estimate, prepay, unknown prices", () => {
  const o = catalog.offerById;
  const cash = priceOffer(o["noom-foundayo"], "cash", { cfg });
  assert.deepEqual([cash.firstMonthUsd, cash.monthlyUsd, cash.upfrontFeeUsd, cash.yearCostUsd], [188, 248, 39, 2916]);
  const bridge = priceOffer(o["noom-foundayo"], "bridge", { copayUsd: 50, cfg });
  assert.deepEqual([bridge.firstMonthUsd, bridge.monthlyUsd, bridge.copayEstimated], [89, 149, false]);
  const plan = priceOffer(o["noom-foundayo"], "plan", { copayUsd: null, cfg });
  assert.deepEqual([plan.monthlyUsd, plan.copayEstimated], [124, true]);
  assert.equal(priceOffer(o["yucca-comp-sema"], "cash", { cfg }).billedUpfrontUsd, 876);
  assert.equal(priceOffer(o["shed-zepbound"], "cash", { cfg }).known, false);
  assert.equal(priceOffer(o["shed-comp-sema"], "cash", { cfg, drugOverrideUsd: 120 }).monthlyUsd, 120);
});

test("safety and age stop before any recommendation", () => {
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight", pregnant: true }).status, "see_doctor");
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight", thyroidCancerHistory: true }).status, "see_doctor");
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight", age: 17 }).status, "under_age");
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight", age: 18 }).status, "recommended");
});

test("never recommends a compounded drug unless asked, and never for diabetes", () => {
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight" }).recommendation.drug.type, "brand");
  const d = rec({ state: "FL", payer: "none", goal: "diabetes", compounded: true });
  assert.equal(d.status, "no_match");
});

test("a covered plan is only used when the partner accepts that payer", () => {
  const r = rec({ state: "VA", payer: "tricare_prime", goal: "weight", formPref: "injection" });
  assert.equal(r.recommendation.offer.id, "noom-zepbound");
  assert.equal(r.recommendation.price.route, "cash", "Noom Med does not list TRICARE");
  assert.ok(r.cheaperOptions.some(l => l.startsWith("TRICARE may cover")));
});

test("a set_price rule can override one offer, and a block rule can remove one", () => {
  const promo = { id: "P1", scope: { offer: "noom-foundayo" }, effect: "set_price", priceUsd: 99, text: "promo", source: "demo-assumption", verified: DATE, to: "2026-12-31" };
  const c2 = buildCatalog({ rules: [...catalog.rules, promo] });
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight" }, { catalog: c2 }).recommendation.price.monthlyUsd, 198);
  assert.equal(rec({ state: "FL", payer: "none", goal: "weight", date: "2027-01-01" }, { catalog: c2 }).recommendation.price.monthlyUsd, 248);
  const block = { id: "B1", scope: { partner: "embody", state: "AL" }, effect: "block", text: "Not shipping to AL", source: "demo-assumption", verified: DATE };
  const c3 = buildCatalog({ rules: [...catalog.rules, block] });
  const r = rec({ state: "AL", payer: "none", goal: "weight", compounded: true }, { catalog: c3 });
  assert.equal(r.recommendation.offer.id, "shed-comp-sema");
  assert.ok(r.excluded.some(e => e.offer === "embody-comp-sema" && e.reason === "rule_block"));
});

test("cheaper options are information only and never the pick", () => {
  const r = rec({ state: "AZ", payer: "medicare", goal: "weight", compounded: true });
  assert.equal(r.recommendation.partner.id, "embody");
  assert.ok(r.cheaperOptions.some(l => l.includes("$50")));
  assert.ok(r.considered.every(c => !c.offer.startsWith("direct-")));
});

test("budget miss explains the lowest price that would fit", () => {
  const r = rec({ state: "WA", payer: "none", goal: "weight", budgetUsd: 100 });
  assert.equal(r.status, "no_match");
  assert.match(r.message, /\$248/);
});

test("trace names the rules behind the answer", () => {
  const r = rec({ state: "PA", payer: "medicaid", goal: "weight" });
  assert.deepEqual(r.trace.coverageRules, ["R51"]);
});

test("a partner's excluded states are respected", () => {
  const partners = catalog.partners.map(p => p.id === "embody" ? { ...p, statesExcluded: ["AL", "MS"] } : p);
  const c2 = buildCatalog({ partners });
  const r = rec({ state: "MS", payer: "none", goal: "weight", compounded: true }, { catalog: c2 });
  assert.equal(r.recommendation.offer.id, "shed-comp-sema");
  assert.ok(r.excluded.some(e => e.offer === "embody-comp-sema" && e.reason === "state_excluded"));
  assert.equal(rec({ state: "TX", payer: "none", goal: "weight", compounded: true }, { catalog: c2 }).recommendation.offer.id, "embody-comp-sema");
});
