"use strict";
/* Coverage step. For each brand drug that treats the user's goal, finds the most specific rule that
   matches the user and returns covered, blocked, unknown (with a hint) or no_plan, plus the rule id. */
const { COVERAGE } = require("../constants");
const { ruleApplies, pickWinner } = require("./scope");

/* Facts the rule scopes can test, for one product. */
function factsFor(profile, extra, productId) {
  return {
    payer: profile.payer, state: profile.state, carrier: profile.carrier, employerSize: profile.employerSize,
    planCoverage: profile.planCoverage, goal: profile.goal, partD2026Filled: profile.partD2026Filled,
    issuer: profile.issuer, county: extra.county, product: productId
  };
}

/* For every brand product that treats the user's goal: covered, blocked, unknown or no_plan,
   with the single rule that decided it. Only allow/block/require rules decide coverage. */
function evaluateCoverage(profile, catalog, { extraRules = [], county, date }) {
  const products = catalog.products.filter(p => p.type === "brand" && p.goals.includes(profile.goal))
    .slice().sort((a, b) => (a.id < b.id ? -1 : 1)); // stable output whatever the row order
  const rules = [...catalog.rules, ...extraRules].filter(r => r.effect !== "set_price");
  return products.map(p => {
    if (profile.payer === "none") return { product: p.id, status: COVERAGE.NO_PLAN, channel: null, copayUsd: null, ruleId: null };
    const facts = factsFor(profile, { county }, p.id);
    const winner = pickWinner(rules.filter(r => ruleApplies(r, facts, date)));
    if (!winner) return { product: p.id, status: COVERAGE.UNKNOWN, channel: null, copayUsd: null, ruleId: null, fact: "planCoverage", hint: "Check your plan's drug list." };
    if (winner.effect === "allow") return { product: p.id, status: COVERAGE.COVERED, channel: winner.channel, copayUsd: winner.copayUsd, ruleId: winner.id, text: winner.text };
    if (winner.effect === "block") return { product: p.id, status: COVERAGE.BLOCKED, channel: null, copayUsd: null, ruleId: winner.id, text: winner.text };
    return { product: p.id, status: COVERAGE.UNKNOWN, channel: null, copayUsd: null, ruleId: winner.id, fact: winner.fact, hint: winner.hint, text: winner.text };
  });
}

module.exports = { evaluateCoverage, factsFor };
