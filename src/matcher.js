"use strict";
const { parseProfile } = require("./profile/schema");
const { recommend } = require("./engine/recommend");
const { defaultCatalog } = require("./data");
const { today } = require("./utils/dates");

/* Validates input, asks each provider for extra rule rows, then runs the pure engine.
   Providers never throw (they fall back), so this only throws ValidationError. */
function createMatcher({ catalog = defaultCatalog(), providers = [], cfg = {}, clock = () => new Date() } = {}) {
  return {
    catalog,
    async match(input) {
      const profile = parseProfile(input);
      const date = profile.date || today(clock());
      const extraRules = [];
      let county, coverageSource = "static";
      const notes = [];
      for (const p of providers) {
        const r = await p.rulesFor(profile, date);
        extraRules.push(...r.rules);
        if (r.county) county = r.county;
        if (r.source !== "static") coverageSource = r.source;
        if (r.note) notes.push(r.note);
      }
      return recommend(profile, catalog, { extraRules, county, coverageSource, coverageNote: notes.join(" ") || null, date, cfg });
    }
  };
}

module.exports = { createMatcher };
