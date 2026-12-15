"use strict";
const C = require("../../src/constants");
const { CARRIERS } = require("../../src/profile/schema");
const { COUNTIES } = require("../../src/data/marketplaceSnapshot");

const ISSUERS = ["Medica", "Blue Cross Blue Shield of North Dakota", "Sanford Health Plan", "UnitedHealthcare", "Ambetter", "Oscar"];
const DATES = ["2025-12-31", "2026-01-01", "2026-06-15", "2026-12-11", "2026-12-31", "2027-01-01", "2027-06-30", "2027-12-31", "2028-01-01"];

/* A random but valid profile. Biased toward the interesting corners (snapshot zips, rule carriers). */
function randomProfile(rng) {
  const payer = rng.pick(C.PAYERS);
  const p = { payer, goal: rng.pick(C.GOALS), date: rng.pick(DATES) };
  if (payer === "marketplace" && rng.bool(0.7)) { const c = rng.pick(COUNTIES); p.state = c.state; p.zip = c.zip; }
  else { p.state = rng.pick(rng.bool(0.4) ? ["PA", "CA", "OH", "TX", "ND", "MA", "MI", "MS"] : C.STATES); if (rng.bool(0.3)) p.zip = String(rng.int(10000, 99999)); }
  if ((C.EMPLOYER_PAYERS.includes(payer) || payer === "fehb") && rng.bool(0.7)) p.carrier = rng.pick(CARRIERS);
  if (payer === "marketplace" && rng.bool(0.6)) p.issuer = rng.pick(ISSUERS);
  if (rng.bool(0.5)) p.planCoverage = rng.pick(C.YES_NO_UNKNOWN);
  if (rng.bool(0.4)) p.employerSize = rng.pick(C.EMPLOYER_SIZES);
  if (rng.bool(0.4)) p.partD2026Filled = rng.pick(C.YES_NO_UNKNOWN);
  if (rng.bool(0.5)) p.formPref = rng.pick(C.FORM_PREFS);
  if (rng.bool(0.5)) p.drugPref = rng.pick(C.DRUG_PREFS);
  if (rng.bool(0.5)) p.compounded = rng.bool();
  if (rng.bool(0.4)) p.prepayOk = rng.bool();
  if (rng.bool(0.35)) p.budgetUsd = rng.int(0, 500);
  if (rng.bool(0.5)) { p.heightIn = rng.int(58, 78); p.weightLb = rng.int(110, 380); }
  if (rng.bool(0.4)) p.age = rng.int(12, 90);
  if (rng.bool(0.05)) p.pregnant = true;
  if (rng.bool(0.05)) p.thyroidCancerHistory = true;
  if (rng.bool(0.04)) p.pancreatitisHistory = true;
  if (rng.bool(0.04)) p.eatingDisorderHistory = true;
  return p;
}

/* Random rule rows over the real products, for engine vs reference agreement on rule sets nobody wrote. */
function randomRules(rng, catalog, n) {
  const products = catalog.products.map(p => p.id);
  const offers = catalog.offers.filter(o => o.kind !== "direct").map(o => o.id);
  const partners = catalog.partners.map(p => p.id);
  const rules = [];
  for (let i = 0; i < n; i++) {
    const scope = {};
    if (rng.bool(0.6)) scope.payer = rng.bool(0.7) ? rng.pick(C.PAYERS) : rng.subset(C.PAYERS, 0.3);
    if (rng.bool(0.3)) scope.state = rng.pick(["PA", "CA", "OH", "TX", "ND"]);
    if (rng.bool(0.3)) scope.goal = rng.pick(C.GOALS);
    if (rng.bool(0.4)) scope.product = rng.subset(products, 0.4);
    if (rng.bool(0.2)) scope.carrier = rng.pick(CARRIERS);
    if (rng.bool(0.15)) scope.planCoverage = rng.pick(C.YES_NO_UNKNOWN);
    const offerScoped = rng.bool(0.2);
    if (offerScoped) { if (rng.bool()) scope.offer = rng.subset(offers, 0.3); else scope.partner = rng.pick(partners); }
    const effect = offerScoped ? rng.pick(["block", "set_price", "allow"]) : rng.pick(["allow", "block", "require"]);
    const r = { id: `X${String(i).padStart(3, "0")}`, scope, effect, text: "random", source: "demo-assumption", verified: rng.pick(["2026-01-01", "2026-06-01", "2026-12-01"]) };
    if (effect === "allow") { r.channel = rng.pick(["plan", "bridge"]); r.copayUsd = rng.bool(0.3) ? null : rng.int(0, 120); }
    if (effect === "require") { r.fact = "planCoverage"; r.hint = "Check your plan."; }
    if (effect === "set_price") { r.priceUsd = rng.int(20, 400); if (!scope.offer && !scope.partner) scope.partner = rng.pick(partners); }
    if (rng.bool(0.3)) r.from = rng.pick(["2026-01-01", "2026-07-01"]);
    if (rng.bool(0.3)) r.to = rng.pick(["2026-12-31", "2027-12-31"]);
    rules.push(r);
  }
  return rules;
}

module.exports = { randomProfile, randomRules, ISSUERS, DATES };
