"use strict";
const { REASONS, COVERAGE } = require("../constants");
const { inRange } = require("../utils/dates");
const { sortBy } = require("../utils/collections");
const { partnerEligibility } = require("./partners");
const { priceOffer } = require("./pricing");
const { ruleApplies, pickWinner } = require("./scope");

function offerFacts(profile, offer, county) {
  return {
    payer: profile.payer, state: profile.state, county, carrier: profile.carrier, issuer: profile.issuer,
    employerSize: profile.employerSize, planCoverage: profile.planCoverage, goal: profile.goal,
    partD2026Filled: profile.partD2026Filled, product: offer.product, partner: offer.partner, offer: offer.id
  };
}

/* Rules that name a partner or an offer act on offers directly (block a seller in a state,
   override a price). Coverage rules never do. */
function offerRules(rules) { return rules.filter(r => r.scope && (r.scope.partner || r.scope.offer)); }

/* Picks the cheapest way to pay for this offer that the user's coverage and the partner allow. */
function chooseRoute(offer, partner, profile, cov) {
  if (cov && cov.status === COVERAGE.COVERED && partner.acceptedPayers.includes(profile.payer) && offer.routes.includes(cov.channel)) {
    return { route: cov.channel, copayUsd: cov.copayUsd };
  }
  return { route: "cash", copayUsd: null };
}

/* Runs every partner offer through the filters in a fixed order. The first failing filter is the
   recorded reason, so "why not X" always has one machine readable answer. */
function evaluateOffers(profile, catalog, { coverage, extraRules = [], county, date, cfg }) {
  const covByProduct = Object.fromEntries(coverage.map(c => [c.product, c]));
  const scoped = offerRules([...catalog.rules, ...extraRules]);
  const eligible = [], excluded = [];

  for (const offer of catalog.offers) {
    if (offer.kind === "direct") continue;
    const partner = catalog.partnerById[offer.partner];
    const product = catalog.productById[offer.product];
    const reject = reason => excluded.push({ offer: offer.id, partner: offer.partner, reason });

    const pe = partnerEligibility(partner, cfg);
    if (!pe.ok) { reject(pe.reason); continue; }
    if (!inRange(date, offer.from, offer.to)) { reject(REASONS.DATE); continue; }
    if (partner.statesExcluded.includes(profile.state)) { reject(REASONS.STATE_EXCLUDED); continue; }
    if (!product.goals.includes(profile.goal)) { reject(REASONS.GOAL); continue; }
    if (product.type === "compounded" && !profile.compounded) { reject(REASONS.COMPOUNDED); continue; }
    if (profile.formPref !== "any" && product.form !== profile.formPref) { reject(REASONS.FORM); continue; }
    if (profile.drugPref !== "any" && product.molecule !== profile.drugPref) { reject(REASONS.DRUG); continue; }

    const facts = offerFacts(profile, offer, county);
    const applicable = scoped.filter(r => ruleApplies(r, facts, date));
    const blocker = pickWinner(applicable.filter(r => r.effect !== "set_price"));
    if (blocker && blocker.effect === "block") { reject(REASONS.RULE_BLOCK); continue; }
    const priceRule = pickWinner(applicable.filter(r => r.effect === "set_price"));

    const { route, copayUsd } = chooseRoute(offer, partner, profile, covByProduct[offer.product]);
    const price = priceOffer(offer, route, { copayUsd, drugOverrideUsd: route === "cash" && priceRule ? priceRule.priceUsd : undefined, cfg });
    if (!price.known) { reject(REASONS.PRICE_UNKNOWN); continue; }
    if (profile.budgetUsd !== undefined && price.monthlyUsd > profile.budgetUsd) { reject(REASONS.BUDGET); excluded[excluded.length - 1].monthlyUsd = price.monthlyUsd; continue; }
    if (offer.commitMonths > 1 && !profile.prepayOk) { reject(REASONS.PREPAY); continue; }

    eligible.push({ offer, partner, product, price, payoutUsd: pe.payoutUsd, ruleIds: [blocker, priceRule].filter(Boolean).map(r => r.id) });
  }
  return { eligible: rank(eligible), excluded };
}

/* Cheapest first year for the user. Ties break on partner id then offer id. Payout is never a key. */
function rank(candidates) {
  return sortBy(candidates, c => c.price.yearCostUsd, c => c.partner.id, c => c.offer.id);
}

module.exports = { evaluateOffers, rank, chooseRoute };
