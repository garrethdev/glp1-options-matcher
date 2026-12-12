"use strict";
/* Profile tests: every field's validation, defaults, cross-field checks, and BMI math and bands. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseProfile } = require("../../src/profile/schema");
const { computeBmi, qualifyBand } = require("../../src/profile/bmi");
const { ValidationError } = require("../../src/errors");

const base = { state: "fl", payer: "none", goal: "weight" };

test("normalizes and applies defaults", () => {
  const p = parseProfile(base);
  assert.equal(p.state, "FL");
  assert.equal(p.formPref, "any");
  assert.equal(p.compounded, false);
  assert.equal(p.planCoverage, "unknown");
  assert.ok(Object.isFrozen(p));
});

test("reports every problem at once, by field", () => {
  try { parseProfile({ payer: "cash", goal: "both", nope: 1, budgetUsd: -5 }); assert.fail("should throw"); }
  catch (e) {
    assert.ok(e instanceof ValidationError);
    const fields = e.details.map(d => d.field).sort();
    assert.deepEqual(fields, ["budgetUsd", "goal", "nope", "payer", "state"]);
    assert.equal(e.status, 400);
  }
});

test("cross field rules", () => {
  assert.throws(() => parseProfile({ ...base, carrier: "kaiser" }), e => e.details[0].field === "carrier");
  assert.throws(() => parseProfile({ ...base, issuer: "Medica" }), e => e.details[0].field === "issuer");
  assert.throws(() => parseProfile({ ...base, heightIn: 66 }), e => e.details[0].field === "weightLb");
  assert.doesNotThrow(() => parseProfile({ ...base, payer: "fehb", carrier: "fep" }));
  assert.doesNotThrow(() => parseProfile({ ...base, payer: "marketplace", issuer: " Medica " }));
});

test("rejects non objects and wrong types", () => {
  for (const bad of [null, 5, "x", []]) assert.throws(() => parseProfile(bad), ValidationError);
  assert.throws(() => parseProfile({ ...base, compounded: "yes" }), e => e.details[0].field === "compounded");
  assert.throws(() => parseProfile({ ...base, age: 30.5 }), e => e.details[0].field === "age");
  assert.throws(() => parseProfile({ ...base, date: "2026-13-01" }), e => e.details[0].field === "date");
});

test("BMI from height and weight, never asked directly", () => {
  assert.equal(computeBmi(66, 200), 32.28);
  assert.equal(computeBmi(0, 200), null);
  assert.equal(qualifyBand({ goal: "weight", heightIn: 66, weightLb: 200 }).band, "likely");
  assert.equal(qualifyBand({ goal: "weight", heightIn: 64, weightLb: 165 }).band, "may");
  assert.equal(qualifyBand({ goal: "weight", heightIn: 68, weightLb: 160 }).band, "unlikely");
  assert.equal(qualifyBand({ goal: "weight" }).band, "skipped");
  assert.equal(qualifyBand({ goal: "diabetes", heightIn: 68, weightLb: 120 }).band, "not_needed");
});

test("BMI band edges are inclusive at 27 and 30", () => {
  // 30.00 exactly: 69 in, 202 lb -> 202*703/4761 = 29.83; find exact edges by search instead of magic numbers
  for (let h = 58; h <= 78; h++) for (let w = 110; w <= 380; w++) {
    const bmi = computeBmi(h, w), band = qualifyBand({ goal: "weight", heightIn: h, weightLb: w }).band;
    const want = bmi >= 30 ? "likely" : bmi >= 27 ? "may" : "unlikely";
    assert.equal(band, want, `h=${h} w=${w} bmi=${bmi}`);
  }
});
