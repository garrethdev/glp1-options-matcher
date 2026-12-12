"use strict";
const { COVERAGE } = require("../constants");
const { inRange } = require("../utils/dates");
const { MESSAGES, capitalize, joinOr } = require("./messages");

/* Known options that are not partners and may cost the user less. Information only: never ranked
   against partners and never the recommendation. */
function cheaperOptions(profile, catalog, { coverage, recommendation, date }) {
  const lines = [];
  const recMonthly = recommendation ? recommendation.price.monthlyUsd : Infinity;
  const recRoute = recommendation ? recommendation.price.route : "cash";
  const fits = p => (profile.formPref === "any" || p.form === profile.formPref) && (profile.drugPref === "any" || p.molecule === profile.drugPref);
  const who = capitalize(MESSAGES.payerLabel(profile.payer));
  const brands = ids => joinOr(ids.slice().sort().map(id => catalog.productById[id].brand));

  const covered = coverage.filter(c => c.status === COVERAGE.COVERED && fits(catalog.productById[c.product]));
  const byCopay = new Map();
  for (const c of covered) {
    const key = c.copayUsd === null ? "unknown" : String(c.copayUsd);
    byCopay.set(key, [...(byCopay.get(key) || []), c.product]);
  }
  for (const [key, ids] of [...byCopay].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (key === "unknown") { if (recRoute === "cash") lines.push(MESSAGES.cheaperCoveredUnknown(who, brands(ids))); }
    else if (Number(key) < recMonthly) lines.push(MESSAGES.cheaperCovered(who, brands(ids), Number(key)));
  }

  const direct = catalog.offers.filter(o => o.kind === "direct" && inRange(date, o.from, o.to)
    && catalog.productById[o.product].goals.includes(profile.goal) && fits(catalog.productById[o.product]) && o.drugMonthlyUsd < recMonthly);
  if (direct.length) {
    const price = Math.min(...direct.map(o => o.drugMonthlyUsd));
    lines.push(MESSAGES.cheaperDirect(brands(direct.filter(o => o.drugMonthlyUsd === price).map(o => o.product)), price));
  }
  return lines;
}

module.exports = { cheaperOptions };
