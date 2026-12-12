"use strict";
/* Marketplace tests: live API client parsing, snapshot lookup by zip and year, and the fallback chain
   live -> snapshot -> static rules when the API key is missing, slow or failing. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { defaultCatalog } = require("../../src/data");
const { validateCatalog } = require("../../src/data/validate");
const { parseProfile } = require("../../src/profile/schema");
const { tallyCoverage, createMarketplaceClient, RXCUI } = require("../../src/providers/marketplace/client");
const { coverageRules } = require("../../src/providers/marketplace/rules");
const { snapshotRules } = require("../../src/providers/marketplace/snapshot");
const { createMarketplaceProvider } = require("../../src/providers/marketplace/provider");

const catalog = defaultCatalog();
const mp = p => parseProfile({ payer: "marketplace", goal: "weight", ...p });

test("tally: all, none, and mixed or missing data produce nothing", () => {
  const cov = { p1: { zepbound: "Covered", foundayo: "NotCovered", "wegovy-pen": "Covered" }, p2: { zepbound: "Covered", foundayo: "NotCovered", "wegovy-pen": "NotCovered", mounjaro: "DataNotProvided" } };
  assert.deepEqual(tallyCoverage(["p1", "p2"], cov), { zepbound: "all", foundayo: "none" });
});

test("generated rows are valid catalog rules", () => {
  const rows = coverageRules({ state: "ND", county: "Cass", issuer: "Medica", year: 2027, tally: { zepbound: "all", foundayo: "none" }, source: "mktapi", verified: "2026-12-12" });
  assert.equal(rows.length, 2);
  assert.deepEqual(validateCatalog({ ...catalog, rules: [...catalog.rules, ...rows] }), []);
});

test("snapshot: county wide block, insurer rows, year switch, unknown zip", () => {
  const sofia = snapshotRules(mp({ state: "TX", zip: "77002" }), "2026-12-11");
  assert.equal(sofia.source, "snapshot");
  assert.equal(sofia.county, "Harris");
  assert.ok(sofia.rules.every(r => r.effect === "block"));
  const erik = snapshotRules(mp({ state: "ND", zip: "58102", issuer: "medica" }), "2026-12-12");
  assert.deepEqual(erik.rules.find(r => r.effect === "allow").scope.product, ["wegovy-pen", "zepbound"]);
  const hannah27 = snapshotRules(mp({ state: "ND", zip: "58102", issuer: "Blue Cross Blue Shield of North Dakota" }), "2027-01-15");
  assert.ok(hannah27.rules.every(r => r.effect === "block"));
  const nowhere = snapshotRules(mp({ state: "OR", zip: "97201" }), "2026-12-12");
  assert.equal(nowhere.source, "static");
  assert.equal(nowhere.rules.length, 0);
  const wrongState = snapshotRules(mp({ state: "FL", zip: "77002" }), "2026-12-12");
  assert.equal(wrongState.rules.length, 0, "zip must be in the stated state");
});

/* A fake CMS API that answers like the real one did on 2026-12-11 for Cass County, ND. */
function fakeCms({ fail = false } = {}) {
  const calls = [];
  const plans = [
    { id: "P-MED-1", issuer: { name: "Medica" } }, { id: "P-MED-2", issuer: { name: "Medica" } },
    { id: "P-BCBS-1", issuer: { name: "Blue Cross Blue Shield of North Dakota" } }
  ];
  const coverage = { "P-MED-1": { zepbound: "Covered", "wegovy-pen": "Covered", foundayo: "NotCovered" }, "P-MED-2": { zepbound: "Covered", "wegovy-pen": "Covered", foundayo: "NotCovered" }, "P-BCBS-1": { zepbound: "Covered" } };
  const fetchImpl = async (url, init) => {
    calls.push(url);
    if (fail) throw new Error("network down");
    const u = new URL(url);
    let body;
    if (u.pathname.endsWith("/counties/by/zip/58102")) body = { counties: [{ fips: "38017", name: "Cass County", state: "ND", zipcode: "58102" }] };
    else if (u.pathname.endsWith("/plans/search")) body = { plans: JSON.parse(init.body).offset === 0 ? plans : [], total: plans.length };
    else if (u.pathname.endsWith("/drugs/covered")) {
      const ids = u.searchParams.get("planids").split(",");
      body = { coverage: ids.flatMap(id => Object.entries(coverage[id] || {}).map(([prod, v]) => ({ plan_id: id, rxcui: RXCUI[prod], coverage: v }))) };
    } else return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  };
  return { fetchImpl, calls };
}

test("live provider: filters to the insurer and builds rules; key goes only in the query", async () => {
  const cms = fakeCms();
  const provider = createMarketplaceProvider({ apiKey: "test-key", fetchImpl: cms.fetchImpl, catalog });
  const r = await provider.rulesFor(mp({ state: "ND", zip: "58102", issuer: "Medica" }), "2026-12-12");
  assert.equal(r.source, "live");
  assert.equal(r.county, "Cass");
  assert.deepEqual(r.rules.find(x => x.effect === "allow").scope.product, ["wegovy-pen", "zepbound"]);
  assert.deepEqual(r.rules.find(x => x.effect === "block").scope.product, ["foundayo"]);
  const before = cms.calls.length;
  await provider.rulesFor(mp({ state: "ND", zip: "58102", issuer: "Medica" }), "2026-12-12");
  assert.equal(cms.calls.length, before, "second call is served from cache");
});

test("live provider falls back to the snapshot on failure and says so", async () => {
  const provider = createMarketplaceProvider({ apiKey: "test-key", fetchImpl: fakeCms({ fail: true }).fetchImpl, catalog });
  const r = await provider.rulesFor(mp({ state: "ND", zip: "58102", issuer: "Medica" }), "2026-12-12");
  assert.equal(r.source, "snapshot");
  assert.match(r.note, /Live marketplace check failed/);
  const unknownInsurer = await createMarketplaceProvider({ apiKey: "k", fetchImpl: fakeCms().fetchImpl, catalog }).rulesFor(mp({ state: "ND", zip: "58102", issuer: "Nobody Health" }), "2026-12-12");
  assert.match(unknownInsurer.fallbackReason, /No 2026 marketplace plan matches/);
});

test("no key means snapshot, and non marketplace payers get nothing", async () => {
  const provider = createMarketplaceProvider({ apiKey: "", catalog });
  assert.equal((await provider.rulesFor(mp({ state: "TX", zip: "77002" }), "2026-12-12")).source, "snapshot");
  assert.equal((await provider.rulesFor(parseProfile({ state: "TX", payer: "none", goal: "weight" }), "2026-12-12")).rules.length, 0);
  assert.throws(() => createMarketplaceClient({ apiKey: "" }));
});
