"use strict";
/* Catalog tests: the shipped data tables validate, every row names a real source, ids are unique,
   and the validator catches each kind of broken row. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildCatalog, defaultCatalog } = require("../../src/data");
const { validateCatalog } = require("../../src/data/validate");
const { CatalogError } = require("../../src/errors");

const catalog = defaultCatalog();
const tables = () => ({ products: [...catalog.products], partners: [...catalog.partners], offers: [...catalog.offers], rules: [...catalog.rules], sources: [...catalog.sources] });

test("the shipped catalog is valid and frozen", () => {
  assert.deepEqual(validateCatalog(tables()), []);
  assert.ok(Object.isFrozen(catalog.rules[0].scope));
});

test("every row names a known source", () => {
  const ids = new Set(catalog.sources.map(s => s.id));
  for (const r of [...catalog.products, ...catalog.partners, ...catalog.offers, ...catalog.rules]) assert.ok(ids.has(r.source), r.id);
});

const BAD = [
  ["fifth effect", t => t.rules.push({ ...t.rules[0], id: "Z1", effect: "maybe" }), /unknown effect/],
  ["unknown product in a rule", t => t.rules.push({ ...t.rules[0], id: "Z2", scope: { product: ["ozempik"] } }), /unknown product/],
  ["typo in a scope field", t => t.rules.push({ ...t.rules[0], id: "Z3", scope: { stat: "PA" } }), /unknown scope field/],
  ["bad date", t => t.rules.push({ ...t.rules[0], id: "Z4", from: "2026-02-30" }), /bad from date/],
  ["from after to", t => t.rules.push({ ...t.rules[0], id: "Z5", from: "2027-01-01", to: "2026-01-01" }), /from is after to/],
  ["missing source", t => t.rules.push({ ...t.rules[0], id: "Z6", source: "nowhere" }), /unknown source/],
  ["duplicate id", t => t.rules.push({ ...t.rules[0] }), /duplicate id/],
  ["allow without channel", t => t.rules.push({ id: "Z7", scope: {}, effect: "allow", text: "x", source: "demo-assumption", verified: "2026-01-01" }), /channel/],
  ["set_price without target", t => t.rules.push({ id: "Z8", scope: {}, effect: "set_price", priceUsd: 5, text: "x", source: "demo-assumption", verified: "2026-01-01" }), /must scope an offer or partner/],
  ["negative price", t => t.offers.push({ ...t.offers[0], id: "Z9", drugMonthlyUsd: -1 }), /non-negative/],
  ["offer for unknown partner", t => t.offers.push({ ...t.offers[0], id: "Z10", partner: "acme" }), /unknown partner/],
  ["http affiliate link", t => t.partners.push({ ...t.partners[0], id: "Z11", affiliateUrl: "http://x" }), /https/],
  ["payout low above high", t => t.partners.push({ ...t.partners[0], id: "Z12", payout: { lowUsd: 300, highUsd: 100 } }), /payout/],
  ["unknown state", t => t.rules.push({ ...t.rules[0], id: "Z13", scope: { state: "XX" } }), /unknown state/]
];

for (const [name, mutate, re] of BAD) {
  test(`validator rejects: ${name}`, () => {
    const t = tables();
    mutate(t);
    const problems = validateCatalog(t);
    assert.ok(problems.some(p => re.test(p)), `${name}: ${problems.join(" | ")}`);
    assert.throws(() => buildCatalog(t), CatalogError);
  });
}
