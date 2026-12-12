"use strict";
const { asArray } = require("../utils/collections");
const { inRange } = require("../utils/dates");

const CASE_INSENSITIVE = new Set(["issuer", "county", "carrier"]);

function fieldMatches(field, wanted, actual) {
  const list = asArray(wanted);
  if (!list.length) return true;
  if (actual === undefined || actual === null) return false;
  if (CASE_INSENSITIVE.has(field)) {
    const a = String(actual).toLowerCase();
    return list.some(w => String(w).toLowerCase() === a);
  }
  return list.includes(actual);
}

/* A rule applies when every scope field it sets matches the facts, and the date is in range. */
function ruleApplies(rule, facts, date) {
  if (!inRange(date, rule.from, rule.to)) return false;
  for (const [field, wanted] of Object.entries(rule.scope || {})) {
    if (!fieldMatches(field, wanted, facts[field])) return false;
  }
  return true;
}

/* How many scope fields a rule constrains. More fields = more specific. */
function specificity(rule) {
  return Object.values(rule.scope || {}).filter(v => asArray(v).length > 0).length;
}

/* Most specific wins; ties go to the newest verified date, then the lowest id, so the answer never
   depends on the order rows are stored in. */
function pickWinner(rules) {
  let best = null;
  for (const r of rules) {
    if (!best) { best = r; continue; }
    const s = specificity(r), bs = specificity(best);
    if (s > bs || (s === bs && (r.verified > best.verified || (r.verified === best.verified && r.id < best.id)))) best = r;
  }
  return best;
}

module.exports = { ruleApplies, specificity, pickWinner, fieldMatches };
