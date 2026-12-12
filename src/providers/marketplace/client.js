"use strict";
/* Live client for the CMS Marketplace API (ACA plans on HealthCare.gov).
   Docs: https://developer.cms.gov/marketplace-api/  Key: https://developer.cms.gov/marketplace-api/key-request.html
   CMS asks for per-user queries, not bulk pulls; this queries one county and one insurer per user. */
const { UpstreamError } = require("../../errors");
const { fetchJson } = require("../../utils/http");

const BASE = "https://marketplace.api.healthcare.gov/api/v1";

/* RxCUI of each product at its starting dose, from /drugs/autocomplete on 2026-12-11. */
const RXCUI = Object.freeze({
  "wegovy-pen": "2553506", "wegovy-pill": "2730161", zepbound: "2669706", foundayo: "2739850",
  "ozempic-pen": "2619154", "ozempic-pill": "2736944", mounjaro: "2601764"
});
const BY_RXCUI = Object.freeze(Object.fromEntries(Object.entries(RXCUI).map(([p, r]) => [r, p])));

function createMarketplaceClient({ apiKey, timeoutMs = 8000, fetchImpl = globalThis.fetch, base = BASE }) {
  if (!apiKey) throw new Error("Marketplace client needs an API key");
  const call = (path, params = {}, body) =>
    fetchJson(`${base}${path}?${new URLSearchParams({ ...params, apikey: apiKey })}`, { method: body ? "POST" : "GET", body, timeoutMs, fetchImpl })
      .catch(e => { throw new UpstreamError(`Marketplace API ${path} failed: ${e.message}`); });

  async function countyByZip(zip) {
    const r = await call(`/counties/by/zip/${zip}`);
    if (!r || !Array.isArray(r.counties) || !r.counties.length) throw new UpstreamError(`No county for zip ${zip}`);
    return r.counties[0];
  }

  async function searchPlans({ fips, state, zip, year, age = 40, income = 52000 }) {
    const plans = [];
    for (let offset = 0; offset < 500; offset += 10) {
      const r = await call("/plans/search", {}, {
        household: { income, people: [{ age, aptc_eligible: true, gender: "Female", uses_tobacco: false }] },
        market: "Individual", place: { countyfips: fips, state, zipcode: zip }, year, offset, limit: 10
      });
      if (!r || !Array.isArray(r.plans)) throw new UpstreamError("Plan search returned no plans array");
      plans.push(...r.plans.map(p => ({ id: p.id, issuer: p.issuer && p.issuer.name })));
      if (!r.plans.length || offset + 10 >= (r.total || 0)) break;
    }
    return plans;
  }

  async function drugsCovered(year, planIds) {
    const out = {};
    for (let i = 0; i < planIds.length; i += 10) {
      const r = await call("/drugs/covered", { year, drugs: Object.values(RXCUI).join(","), planids: planIds.slice(i, i + 10).join(",") });
      for (const row of (r && r.coverage) || []) {
        const product = BY_RXCUI[row.rxcui];
        if (product) (out[row.plan_id] ||= {})[product] = row.coverage;
      }
    }
    return out;
  }

  return { countyByZip, searchPlans, drugsCovered };
}

/* Per product: "all" if every checked plan covers it, "none" if none does. Mixed and
   DataNotProvided produce nothing, so the engine stays at "unknown". */
function tallyCoverage(planIds, coverageByPlan) {
  const counts = {};
  for (const id of planIds) for (const [product, v] of Object.entries(coverageByPlan[id] || {})) {
    if (v !== "Covered" && v !== "NotCovered") continue;
    const t = (counts[product] ||= { covered: 0, total: 0 });
    t.total++; if (v === "Covered") t.covered++;
  }
  const tally = {};
  for (const [p, t] of Object.entries(counts)) {
    if (t.covered === t.total) tally[p] = "all";
    else if (t.covered === 0) tally[p] = "none";
  }
  return tally;
}

module.exports = { createMarketplaceClient, tallyCoverage, RXCUI };
