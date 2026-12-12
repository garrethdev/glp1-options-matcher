"use strict";
/* Browser entry. Bundled into web/vendor/matcher.bundle.js by scripts/build-web.js so the web app can
   run the same engine locally when the backend is unreachable (fallback mode). Pure modules only. */
const C = require("./constants");
const { recommend } = require("./engine/recommend");
const { defaultCatalog } = require("./data");
const { parseProfile, CARRIERS } = require("./profile/schema");
const { snapshotRules } = require("./providers/marketplace/snapshot");
const { buildAnswers, prefillParams } = require("./handoff/answers");
const { partnerUrl, partnerPrefill } = require("./handoff/links");
const { normalizeRxId } = require("./handoff/rx");
const { eligiblePartners } = require("./engine/partners");
const { engineConfig } = require("./config");
const { formatUsd } = require("./utils/money");
const { randomId } = require("./utils/ids");
const { today } = require("./utils/dates");

function matchLocal(input) {
  const profile = parseProfile(input);
  const date = profile.date || today();
  const snap = snapshotRules(profile, date);
  return recommend(profile, defaultCatalog(), { extraRules: snap.rules, county: snap.county, coverageSource: snap.source, coverageNote: snap.note, date, cfg: engineConfig() });
}

module.exports = {
  constants: C, CARRIERS, matchLocal, parseProfile, defaultCatalog, buildAnswers, prefillParams, partnerUrl, partnerPrefill,
  normalizeRxId, eligiblePartners: () => eligiblePartners(defaultCatalog(), engineConfig()), formatUsd, randomId
};
