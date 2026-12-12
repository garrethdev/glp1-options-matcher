"use strict";
const { yearOf } = require("../../utils/dates");
const { createMarketplaceClient, tallyCoverage } = require("./client");
const { coverageRules } = require("./rules");
const { snapshotRules } = require("./snapshot");
const { validateCatalog } = require("../../data/validate");

/* Live first, recorded snapshot second, static rules last. Never throws: any failure falls back and
   says why in `note`, so a user always gets an answer. */
function createMarketplaceProvider({ apiKey, live = true, timeoutMs, fetchImpl, logger, catalog, cacheTtlMs = 6 * 3600 * 1000 }) {
  const client = apiKey && live ? createMarketplaceClient({ apiKey, timeoutMs, fetchImpl }) : null;
  const cache = new Map();

  async function liveRules(profile, date) {
    const year = yearOf(date);
    const key = `${profile.zip}|${year}`;
    let entry = cache.get(key);
    if (!entry || entry.expires < Date.now()) {
      const county = await client.countyByZip(profile.zip);
      const plans = await client.searchPlans({ fips: county.fips, state: county.state, zip: profile.zip, year, age: profile.age, income: profile.incomeUsd });
      entry = { county, plans, coverage: {}, expires: Date.now() + cacheTtlMs };
      cache.set(key, entry);
    }
    const { county, plans } = entry;
    if (county.state !== profile.state) throw new Error(`Zip ${profile.zip} is in ${county.state}, not ${profile.state}`);
    let mine = plans;
    if (profile.issuer) mine = plans.filter(p => p.issuer && p.issuer.toLowerCase().includes(profile.issuer.toLowerCase()));
    if (!mine.length) throw new Error(`No ${year} marketplace plan matches that insurer in ${county.name}`);
    const need = mine.map(p => p.id).filter(id => !entry.coverage[id]);
    if (need.length) Object.assign(entry.coverage, await client.drugsCovered(year, need));
    const tally = tallyCoverage(mine.map(p => p.id), entry.coverage);
    const rules = coverageRules({ state: county.state, county: county.name.replace(/ County$/, ""), issuer: profile.issuer || "*", year, tally, source: "mktapi", verified: date });
    if (catalog) {
      const problems = validateCatalog({ ...catalog, rules: [...catalog.rules, ...rules] });
      if (problems.length) throw new Error(`Provider rows failed validation: ${problems[0]}`);
    }
    return { rules, county: county.name.replace(/ County$/, ""), source: "live", note: `Checked ${mine.length} marketplace plans live with the CMS API.` };
  }

  return {
    name: "marketplace",
    async rulesFor(profile, date) {
      if (profile.payer !== "marketplace") return { rules: [], county: undefined, source: "static", note: null };
      if (client && profile.zip) {
        try { return await liveRules(profile, date); }
        catch (e) {
          if (logger) logger.warn("marketplace_live_failed", { reason: e.message });
          const snap = snapshotRules(profile, date);
          return { ...snap, note: `Live marketplace check failed, so we used ${snap.source === "snapshot" ? "recorded data" : "general rules"}. ${snap.note || ""}`.trim(), fallbackReason: e.message };
        }
      }
      return snapshotRules(profile, date);
    }
  };
}

module.exports = { createMarketplaceProvider };
