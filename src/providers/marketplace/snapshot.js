"use strict";
const { COUNTIES, ENTRIES, recordedOn } = require("../../data/marketplaceSnapshot");
const { coverageRules } = require("./rules");
const { yearOf } = require("../../utils/dates");

function countyForZip(zip) { return COUNTIES.find(c => c.zip === zip) || null; }

/* Recorded coverage for a marketplace user. Pure and synchronous, so it also runs in the browser. */
function snapshotRules(profile, date) {
  if (profile.payer !== "marketplace") return { rules: [], county: undefined, source: "static", note: null };
  const c = profile.zip ? countyForZip(profile.zip) : null;
  if (!c || c.state !== profile.state) return { rules: [], county: undefined, source: "static", note: "No recorded marketplace data for this zip code, so coverage is unknown." };
  const year = yearOf(date);
  const inCounty = ENTRIES.filter(e => e.county === c.county && e.year === year);
  let picked = [];
  if (profile.issuer) {
    const want = profile.issuer.toLowerCase();
    picked = inCounty.filter(e => e.issuer !== "*" && e.issuer.toLowerCase().includes(want));
  }
  const countyWide = inCounty.filter(e => e.issuer === "*");
  const rules = [...picked, ...countyWide].flatMap(e => coverageRules({
    state: c.state, county: c.county, issuer: e.issuer === "*" ? "*" : (profile.issuer || e.issuer), year, tally: e.coverage, source: "mktapi-snapshot", verified: recordedOn
  }));
  return { rules, county: c.county, source: rules.length ? "snapshot" : "static",
    note: rules.length ? `Marketplace coverage recorded from the CMS API on ${recordedOn}.` : "No recorded marketplace data for this insurer and year, so coverage is unknown." };
}

module.exports = { snapshotRules, countyForZip };
