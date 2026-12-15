"use strict";
/* Randomized tests (seeded, replay with TEST_SEED): engine agrees with an independent reference,
   invariants hold on every answer, payout and row order never change the ranking. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { defaultCatalog, buildCatalog } = require("../../src/data");
const { recommend } = require("../../src/engine/recommend");
const { parseProfile } = require("../../src/profile/schema");
const { snapshotRules } = require("../../src/providers/marketplace/snapshot");
const { partnerEligibility } = require("../../src/engine/partners");
const { engineConfig } = require("../../src/config");
const { ValidationError } = require("../../src/errors");
const { refRecommend } = require("../helpers/reference");
const { randomProfile, randomRules } = require("../helpers/gen");
const { rngFor, CASES, fail } = require("../helpers/seed");

const catalog = defaultCatalog();
const CFG = engineConfig();

function run(raw, cat = catalog, cfg = CFG) {
  const profile = parseProfile(raw);
  const snap = snapshotRules(profile, profile.date);
  return { profile, snap, result: recommend(profile, cat, { extraRules: snap.rules, county: snap.county, date: profile.date, cfg }) };
}
function summary(r) {
  const rec = r.recommendation;
  return rec ? { status: r.status, offer: rec.offer.id, route: rec.price.route, monthly: rec.price.monthlyUsd } : { status: r.status };
}
function randomCfg(rng) {
  return { ...CFG, payoutBasis: rng.pick(["high", "low"]), allowUncheckedWarning: rng.bool(0.7), minPayoutUsd: rng.pick([100, 150, 159, 200, 300]), planCopayEstimateUsd: rng.pick([0, 25, 40]) };
}

/* The real data with one live partner's FDA check wiped, so the "not checked" switch is exercised on every run. */
const UNCHECKED_CATALOGS = ["noom-med", "shed", "yucca", "trimrx", "embody"].map(id => buildCatalog({
  partners: catalog.partners.map(p => p.id === id ? { ...p, warningLetter: { status: "not_checked", date: null } } : p)
}));

test("engine agrees with the independent reference on random profiles and configs", () => {
  const rng = rngFor("agree-real");
  for (let i = 0; i < CASES; i++) {
    const raw = randomProfile(rng), cfg = randomCfg(rng);
    const cat = rng.bool(0.3) ? rng.pick(UNCHECKED_CATALOGS) : catalog;
    const { profile, snap, result } = run(raw, cat, cfg);
    const ref = refRecommend(profile, cat, { extra: snap.rules, county: snap.county, date: profile.date, cfg });
    if (!cfg.allowUncheckedWarning && result.recommendation) {
      assert.notEqual(cat.partnerById[result.recommendation.partner.id].warningLetter.status, "not_checked", fail("agree-real", i, { raw, cfg }, "an unchecked partner was listed"));
    }
    const want = ref.status === "recommended" ? { status: ref.status, offer: ref.offer, route: ref.route, monthly: ref.monthly } : { status: ref.status };
    assert.deepEqual(summary(result), want, fail("agree-real", i, { raw, cfg }, "engine and reference disagree"));
    if (ref.status === "recommended") assert.deepEqual(result.options.map(o => o.offer.id), ref.top, fail("agree-real", i, { raw, cfg }, "cards differ from the reference top three"));
  }
});

test("engine agrees with the reference on randomly generated rule sets", () => {
  const rng = rngFor("agree-random-rules");
  for (let i = 0; i < Math.ceil(CASES / 2); i++) {
    const rules = randomRules(rng, catalog, rng.int(1, 25));
    const cat = buildCatalog({ rules: rng.bool(0.5) ? [...catalog.rules, ...rules] : rules });
    const raw = randomProfile(rng), cfg = randomCfg(rng);
    const { profile, snap, result } = run(raw, cat, cfg);
    const ref = refRecommend(profile, cat, { extra: snap.rules, county: snap.county, date: profile.date, cfg });
    const want = ref.status === "recommended" ? { status: ref.status, offer: ref.offer, route: ref.route, monthly: ref.monthly } : { status: ref.status };
    assert.deepEqual(summary(result), want, fail("agree-random-rules", i, { raw, cfg, rules }, "disagree on random rules"));
    if (ref.coverage) for (const c of result.coverage) assert.equal(c.status, ref.coverage[c.product].status, fail("agree-random-rules", i, { raw, rules }, `coverage ${c.product}`));
  }
});

test("invariants hold for every recommendation", () => {
  const rng = rngFor("invariants");
  for (let i = 0; i < CASES; i++) {
    const raw = randomProfile(rng), cfg = randomCfg(rng);
    const { profile, result } = run(raw, catalog, cfg);
    const msg = m => fail("invariants", i, { raw, cfg }, m);
    if (profile.pregnant || profile.thyroidCancerHistory || profile.pancreatitisHistory || profile.eatingDisorderHistory) {
      assert.equal(result.status, "see_doctor", msg("safety"));
      assert.deepEqual(result.options, [], msg("no cards on a safety stop"));
      continue;
    }
    if (profile.age !== undefined && profile.age < 18) { assert.equal(result.status, "under_age", msg("age")); continue; }
    const rec = result.recommendation;
    assert.equal(Boolean(rec), result.status === "recommended", msg("status matches presence"));
    assert.ok(Array.isArray(result.options) && result.options.length <= 3, msg("at most three cards"));
    assert.equal(result.options.length, Math.min(3, result.considered ? result.considered.length : 0), msg("a card for each of the top three"));
    if (!rec) continue;
    assert.deepEqual(result.options[0], rec, msg("the first card is the pick"));
    result.options.forEach((card, k) => {
      assert.equal(card.offer.id, result.considered[k].offer, msg("cards follow the ranking"));
      assert.equal(card.price.yearCostUsd, result.considered[k].yearCostUsd, msg("card price matches the ranking"));
      const cp = catalog.productById[card.drug.productId];
      if (cp.type === "compounded") assert.ok(profile.compounded, msg("no compounded card unless asked"));
      if (profile.budgetUsd !== undefined) assert.ok(card.price.monthlyUsd <= profile.budgetUsd, msg("every card within budget"));
    });
    const partner = catalog.partnerById[rec.partner.id], product = catalog.productById[rec.drug.productId], offer = catalog.offerById[rec.offer.id];
    assert.ok(partnerEligibility(partner, cfg).ok, msg("partner eligible"));
    assert.ok(partnerEligibility(partner, cfg).payoutUsd > cfg.minPayoutUsd, msg("payout above floor"));
    assert.notEqual(partner.warningLetter.status, "letter", msg("no warning letter"));
    assert.ok(product.goals.includes(profile.goal), msg("goal"));
    if (product.type === "compounded") assert.ok(profile.compounded, msg("compounded only when asked"));
    if (profile.formPref !== "any") assert.equal(product.form, profile.formPref, msg("form"));
    if (profile.drugPref !== "any") assert.equal(product.molecule, profile.drugPref, msg("drug"));
    if (profile.budgetUsd !== undefined) assert.ok(rec.price.monthlyUsd <= profile.budgetUsd, msg("budget"));
    if (offer.commitMonths > 1) assert.ok(profile.prepayOk, msg("prepay"));
    assert.ok(!partner.statesExcluded.includes(profile.state), msg("state"));
    assert.ok(rec.price.monthlyUsd >= 0 && rec.price.firstMonthUsd >= 0, msg("prices non-negative"));
    if (rec.price.route !== "cash") assert.ok(partner.acceptedPayers.includes(profile.payer), msg("plan route needs an accepting partner"));
    assert.equal(result.considered[0].offer, rec.offer.id, msg("pick is the top ranked"));
    for (let k = 1; k < result.considered.length; k++) assert.ok(result.considered[k - 1].yearCostUsd <= result.considered[k].yearCostUsd, msg("ranked by cost"));
    assert.ok(!result.cheaperOptions.some(l => l.includes(partner.name)), msg("cheaper options never repeat the pick"));
  }
});

test("payout never changes the ranking, only who is eligible", () => {
  const rng = rngFor("payout-independence");
  for (let i = 0; i < Math.ceil(CASES / 2); i++) {
    const raw = randomProfile(rng);
    const partners = catalog.partners.map(p => {
      const ok = partnerEligibility(p, CFG).ok;
      const v = ok ? rng.int(151, 5000) : rng.int(0, 150);
      return { ...p, payout: { ...p.payout, lowUsd: v, highUsd: v } };
    });
    const repaid = buildCatalog({ partners });
    assert.deepEqual(summary(run(raw, repaid).result), summary(run(raw).result), fail("payout-independence", i, raw, "payout moved the pick"));
  }
});

test("row order never changes the answer", () => {
  const rng = rngFor("order-independence");
  for (let i = 0; i < Math.ceil(CASES / 2); i++) {
    const raw = randomProfile(rng);
    const shuffled = buildCatalog({ rules: rng.shuffle(catalog.rules), offers: rng.shuffle(catalog.offers), partners: rng.shuffle(catalog.partners), products: rng.shuffle(catalog.products) });
    const a = run(raw).result, b = run(raw, shuffled).result;
    assert.deepEqual(summary(b), summary(a), fail("order-independence", i, raw, "order changed the pick"));
    assert.deepEqual(b.trace, a.trace, fail("order-independence", i, raw, "order changed the trace"));
    assert.deepEqual(b.coverage, a.coverage, fail("order-independence", i, raw, "order changed the coverage list"));
    assert.deepEqual(b.cheaperOptions, a.cheaperOptions, fail("order-independence", i, raw, "order changed the cheaper options"));
  }
});

test("a rule for another state changes nothing; a targeted block removes exactly that offer", () => {
  const rng = rngFor("targeted-change");
  for (let i = 0; i < Math.ceil(CASES / 2); i++) {
    const raw = randomProfile(rng);
    const base = run(raw).result;
    const other = raw.state === "WY" ? "VT" : "WY";
    const elsewhere = buildCatalog({ rules: [...catalog.rules, { id: "ZZ1", scope: { state: other }, effect: "block", text: "x", source: "demo-assumption", verified: "2026-12-12" }] });
    assert.deepEqual(summary(run(raw, elsewhere).result), summary(base), fail("targeted-change", i, raw, "another state's rule leaked"));
    if (!base.recommendation) continue;
    const target = base.recommendation.offer.id;
    const blocked = buildCatalog({ rules: [...catalog.rules, { id: "ZZ2", scope: { offer: target }, effect: "block", text: "x", source: "demo-assumption", verified: "2099-01-01" }] });
    const after = run(raw, blocked).result;
    assert.notEqual(after.recommendation && after.recommendation.offer.id, target, fail("targeted-change", i, raw, "block ignored"));
    const expectedNext = base.considered.find(c => c.offer !== target);
    assert.equal(after.recommendation ? after.recommendation.offer.id : undefined, expectedNext ? expectedNext.offer : undefined, fail("targeted-change", i, raw, "block changed more than one offer"));
  }
});

test("fuzzed profiles fail only with a ValidationError that names a field", () => {
  const rng = rngFor("profile-fuzz");
  const junk = () => rng.pick([null, undefined, true, false, 0, -1, 1.5, 1e12, "", "x", "FL", "fl", "weight", [], {}, "2026-02-30", "99999", NaN, Infinity]);
  const fields = ["state", "payer", "goal", "zip", "carrier", "issuer", "planCoverage", "employerSize", "partD2026Filled", "formPref", "drugPref", "compounded", "prepayOk", "budgetUsd", "heightIn", "weightLb", "age", "incomeUsd", "pregnant", "thyroidCancerHistory", "date", "bogus"];
  for (let i = 0; i < CASES; i++) {
    const raw = randomProfile(rng);
    for (const f of rng.subset(fields, 0.2)) raw[f] = junk();
    try { const p = parseProfile(raw); recommend(p, catalog, { date: "2026-12-12" }); }
    catch (e) {
      assert.ok(e instanceof ValidationError, fail("profile-fuzz", i, raw, `unexpected ${e.name}: ${e.message}`));
      assert.ok(e.details.length && e.details.every(d => d.field && d.message), fail("profile-fuzz", i, raw, "error without field"));
    }
  }
});
