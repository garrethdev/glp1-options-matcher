"use strict";
/* The check-in adapter and the result cards: the app's own answers map to the right engine fields,
   every stop works from a chip, and a response carries the pick plus up to two runners up. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { defaultCatalog } = require("../../src/data");
const { recommend, MAX_OPTIONS } = require("../../src/engine/recommend");
const { parseProfile } = require("../../src/profile/schema");
const { profileFromCheckin, checkinMeta, STATE_NAMES } = require("../../src/profile/checkin");
const { engineConfig } = require("../../src/config");
const { ValidationError } = require("../../src/errors");
const C = require("../../src/constants");
const { MESSAGES } = require("../../src/engine/messages");

const catalog = defaultCatalog();
const cfg = engineConfig();
const DATE = "2026-12-12";
const rec = p => recommend({ date: DATE, ...p }, catalog, { cfg });
const viaCheckin = a => recommend({ date: DATE, ...profileFromCheckin(a) }, catalog, { cfg });

test("check-in answers become a valid engine profile", () => {
  const p = profileFromCheckin({ state: "Ohio", age: "50_59", heightFt: 5, heightIn: 5, weightLb: 182, prefer: "shot", compounded: true, coverage: "none", budget: "150_300", prepayOk: false, history: ["none"] });
  assert.deepEqual(p, { goal: "weight", state: "OH", age: 55, heightIn: 65, weightLb: 182, formPref: "injection", compounded: true, prepayOk: false, payer: "none", budgetUsd: 300 });
  assert.doesNotThrow(() => parseProfile(p));
});

test("every state name and code maps to a code the engine knows", () => {
  for (const [name, code] of Object.entries(STATE_NAMES)) {
    assert.ok(C.STATES.includes(code), name);
    assert.equal(profileFromCheckin({ state: name }).state, code);
    assert.equal(profileFromCheckin({ state: name.toUpperCase() }).state, code);
    assert.equal(profileFromCheckin({ state: code.toLowerCase() }).state, code);
  }
  assert.equal(Object.keys(STATE_NAMES).length, C.STATES.length);
});

test("every choice the meta lists is accepted and gives a profile the engine takes", () => {
  const m = checkinMeta();
  for (const age of m.age) for (const coverage of m.coverage) for (const budget of m.budget) for (const prefer of m.prefer) {
    const p = profileFromCheckin({ state: "Texas", age, coverage, budget, prefer });
    assert.doesNotThrow(() => parseProfile(p), JSON.stringify({ age, coverage, budget, prefer }));
    assert.ok(C.PAYERS.includes(p.payer));
  }
});

test("coverage choices map to the documented payers; no answer means paying cash", () => {
  const payer = c => profileFromCheckin({ state: "TX", ...(c ? { coverage: c } : {}) }).payer;
  assert.equal(payer(), "none");
  assert.equal(payer("none"), "none");
  assert.equal(payer("job"), "employer_fi");
  assert.equal(payer("marketplace"), "marketplace");
  assert.equal(payer("medicare"), "medicare");
  assert.equal(payer("medicaid"), "medicaid");
  assert.equal(payer("tricare"), "tricare_prime");
  assert.equal(payer("federal"), "fehb");
});

test("budget bands: the two lower bands cap the monthly price, the others set no limit", () => {
  const b = v => profileFromCheckin({ state: "TX", budget: v }).budgetUsd;
  assert.equal(b("under_150"), 150);
  assert.equal(b("150_300"), 300);
  assert.equal(b("over_300"), undefined);
  assert.equal(b("not_sure"), undefined);
});

test("each history chip stops with see_doctor, through the adapter and through the engine field", () => {
  for (const chip of ["thyroid_cancer", "pancreatitis", "eating_disorder", "pregnant_or_nursing"]) {
    const r = viaCheckin({ state: "Ohio", heightFt: 5, heightIn: 5, weightLb: 182, history: [chip] });
    assert.equal(r.status, "see_doctor", chip);
    assert.equal(r.recommendation, null);
    assert.deepEqual(r.options, []);
  }
  for (const field of ["pregnant", "thyroidCancerHistory", "pancreatitisHistory", "eatingDisorderHistory"]) {
    assert.equal(rec({ state: "OH", payer: "none", goal: "weight", [field]: true }).status, "see_doctor", field);
  }
  assert.equal(viaCheckin({ state: "Ohio", heightFt: 5, heightIn: 5, weightLb: 182, compounded: true, history: ["none"] }).status, "recommended");
  assert.equal(viaCheckin({ state: "Ohio", heightFt: 5, heightIn: 5, weightLb: 182, compounded: true, history: [] }).status, "recommended");
});

test("under 18 and a low BMI stop from the check-in answers", () => {
  assert.equal(viaCheckin({ state: "Ohio", age: "under_18" }).status, "under_age");
  assert.equal(viaCheckin({ state: "Ohio", age: "40_49", heightFt: 5, heightIn: 5, weightLb: 150 }).status, "unlikely_to_qualify");
  assert.equal(viaCheckin({ state: "Ohio", age: "40_49", heightFt: 5, heightIn: 5, weightLb: 165, compounded: true }).qualify.band, "may");
});

test("bad answers are all reported at once, by name, and unused answers are refused", () => {
  assert.throws(() => profileFromCheckin({ state: "Atlantis", age: "old", heightFt: 9, weightLb: 20, prefer: "patch", coverage: "vip", budget: "lots", history: ["none", "pancreatitis"], doctor: "yes", conditions: ["joint pain"] }),
    e => e instanceof ValidationError && ["age", "budget", "conditions", "coverage", "doctor", "heightFt", "history", "prefer", "state", "weightLb"].every(f => e.details.some(d => d.field === f)));
  assert.throws(() => profileFromCheckin({}), e => e instanceof ValidationError && e.details[0].field === "state");
  assert.throws(() => profileFromCheckin(null), ValidationError);
  assert.throws(() => profileFromCheckin([]), ValidationError);
  assert.throws(() => profileFromCheckin({ state: "TX", heightFt: 5 }), e => e.details.some(d => d.field === "weightLb"));
  assert.throws(() => profileFromCheckin({ state: "TX", weightLb: 180 }), e => e.details.some(d => d.field === "heightFt"));
  assert.throws(() => profileFromCheckin({ state: "TX", history: ["constructor"] }), ValidationError);
  assert.throws(() => profileFromCheckin({ state: "TX", age: "constructor" }), ValidationError);
  assert.throws(() => profileFromCheckin({ state: "TX", coverage: "toString" }), ValidationError);
  assert.throws(() => profileFromCheckin({ state: "TX", compounded: "yes" }), ValidationError);
});

test("the design's sample woman: no card without a yes to compounded, three cards with it", () => {
  const sample = { state: "Ohio", age: "50_59", heightFt: 5, heightIn: 5, weightLb: 182, prefer: "shot", coverage: "none", budget: "150_300" };
  const no = viaCheckin(sample);
  assert.equal(no.status, "no_match");
  assert.deepEqual(no.options, []);
  assert.match(no.message, /lowest monthly price that fits your other answers is \$398/);
  const yes = viaCheckin({ ...sample, compounded: true });
  assert.equal(yes.status, "recommended");
  assert.deepEqual(yes.options.map(o => o.offer.id), ["embody-comp-sema", "shed-comp-sema", "trimrx-comp-sema"]);
  assert.deepEqual(yes.options.map(o => o.price.monthlyUsd), [79, 159, 199]);
});

test("cards: the first is the pick, each has what a result card shows, never more than three", () => {
  const r = rec({ state: "OH", payer: "none", goal: "weight", compounded: true, prepayOk: true });
  assert.equal(MAX_OPTIONS, 3);
  assert.equal(r.options.length, 3);
  assert.ok(r.considered.length > 3);
  assert.deepEqual(r.options[0], r.recommendation);
  r.options.forEach((card, i) => {
    assert.equal(card.offer.id, r.considered[i].offer);
    assert.ok(card.partner.name && card.drug.brand && card.drug.form && card.drug.type);
    for (const k of ["firstMonthUsd", "monthlyUsd", "yearCostUsd", "commitMonths", "route"]) assert.ok(card.price[k] !== undefined, k);
    assert.ok("upfrontFeeUsd" in card.price);
    assert.ok(Array.isArray(card.notes) && card.notes.length > 0);
    assert.ok(Array.isArray(card.handoff.checklist));
  });
  for (let i = 1; i < r.options.length; i++) assert.ok(r.options[i - 1].price.yearCostUsd <= r.options[i].price.yearCostUsd);
  const one = rec({ state: "OH", payer: "none", goal: "weight", compounded: true, budgetUsd: 100 });
  assert.equal(one.options.length, 1);
  assert.equal(one.options[0].offer.id, "embody-comp-sema");
});

test("copy shown to a person never says we recommend a service", () => {
  const texts = [];
  (function walk(v) { if (typeof v === "string") texts.push(v); else if (typeof v === "function") texts.push(String(v(...Array(v.length).fill("X")))); else if (v && typeof v === "object") Object.values(v).forEach(walk); })(MESSAGES);
  for (const t of texts) assert.doesNotMatch(t, /recommend/i, t);
});
