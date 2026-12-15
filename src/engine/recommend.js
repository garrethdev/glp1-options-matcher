"use strict";
const { RESULT_STATUS, QUALIFY, REASONS } = require("../constants");
const { today } = require("../utils/dates");
const { qualifyBand } = require("../profile/bmi");
const { parseProfile } = require("../profile/schema");
const { engineConfig } = require("../config");
const { evaluateCoverage } = require("./coverage");
const { evaluateOffers } = require("./offers");
const { cheaperOptions } = require("./cheaper");
const { MESSAGES } = require("./messages");

/* How many result cards a response carries: the pick and up to two runners up. */
const MAX_OPTIONS = 3;

/* The whole decision, as a pure function: same inputs, same answer. No clock unless `date` is
   missing, no network, no globals. An LLM never runs here.

   opts.extraRules     rule rows from a provider (marketplace API or snapshot)
   opts.county         county name from the provider, for county scoped rows
   opts.coverageSource "live" | "snapshot" | "static", echoed back
   opts.date           YYYY-MM-DD the prices and rules are evaluated on
   opts.cfg            engine config (payout floor, payout basis, copay estimate) */
function recommend(input, catalog, opts = {}) {
  const profile = input && Object.isFrozen(input) && input.payer ? input : parseProfile(input);
  const cfg = { ...engineConfig(), ...(opts.cfg || {}) };
  const date = profile.date || opts.date || today();
  const base = {
    asOf: date,
    disclosure: MESSAGES.disclosure,
    coverageSource: opts.coverageSource || "static",
    coverageNote: opts.coverageNote || null
  };

  if (profile.pregnant || profile.thyroidCancerHistory || profile.pancreatitisHistory || profile.eatingDisorderHistory) return { ...base, status: RESULT_STATUS.SEE_DOCTOR, message: MESSAGES.seeDoctor, recommendation: null, options: [] };
  if (profile.age !== undefined && profile.age < 18) return { ...base, status: RESULT_STATUS.UNDER_AGE, message: MESSAGES.underAge, recommendation: null, options: [] };

  const q = qualifyBand(profile);
  const qualify = { band: q.band, message: MESSAGES.qualify[q.band] || "" };
  if (q.band === QUALIFY.UNLIKELY) return { ...base, status: RESULT_STATUS.UNLIKELY_TO_QUALIFY, message: MESSAGES.unlikely, qualify, recommendation: null, options: [] };

  const coverage = evaluateCoverage(profile, catalog, { extraRules: opts.extraRules, county: opts.county, date });
  const { eligible, excluded } = evaluateOffers(profile, catalog, { coverage, extraRules: opts.extraRules, county: opts.county, date, cfg });
  const top = eligible[0] || null;
  /* The pick plus the next cheapest offers, each with everything a result card needs.
     options[0] is always the same object the `recommendation` field carries. */
  const options = eligible.slice(0, MAX_OPTIONS).map(c => describe(c, profile, catalog, coverage));
  const recommendation = options[0] || null;
  const cheaper = cheaperOptions(profile, catalog, { coverage, recommendation, date });

  let message = null;
  if (!recommendation) {
    message = MESSAGES.noMatch;
    const budgetMisses = excluded.filter(e => e.reason === REASONS.BUDGET);
    if (budgetMisses.length) message += ` ${MESSAGES.budget(Math.min(...budgetMisses.map(e => e.monthlyUsd)))}`;
  }

  return {
    ...base,
    status: recommendation ? RESULT_STATUS.RECOMMENDED : RESULT_STATUS.NO_MATCH,
    message,
    qualify,
    recommendation,
    options,
    cheaperOptions: cheaper,
    coverage: coverage.map(c => ({ ...c, brand: catalog.productById[c.product].brand })),
    considered: eligible.map(c => ({ offer: c.offer.id, partner: c.partner.id, monthlyUsd: c.price.monthlyUsd, yearCostUsd: c.price.yearCostUsd, route: c.price.route })),
    excluded,
    trace: {
      coverageRules: [...new Set(coverage.map(c => c.ruleId).filter(Boolean))].sort(),
      offerRules: top ? top.ruleIds : []
    }
  };
}

function describe(top, profile, catalog, coverage) {
  const { offer, partner, product, price } = top;
  const cov = coverage.find(c => c.product === product.id);
  const notes = [MESSAGES.routeNote[price.route]];
  if (price.route === "cash" && partner.billsInsurance && partner.acceptedPayers.includes(profile.payer) && cov && cov.status === "unknown") notes.push(MESSAGES.coverageCheck);
  if (price.copayEstimated) notes.push(MESSAGES.copayUnknown);
  if (price.upfrontFeeUsd === null) notes.push(MESSAGES.upfrontUnknown);
  if (offer.commitMonths > 1) notes.push(MESSAGES.prepay(offer.commitMonths));
  if (product.type === "compounded") notes.push(MESSAGES.compounded);
  if (partner.warningLetter.status === "not_checked") notes.push(MESSAGES.warningUnchecked);
  if (!offer.verified) notes.push(MESSAGES.unverified);

  return {
    partner: { id: partner.id, name: partner.name },
    offer: { id: offer.id },
    drug: { productId: product.id, brand: product.brand, molecule: product.molecule, form: product.form, type: product.type },
    price,
    coverage: cov ? { status: cov.status, ruleId: cov.ruleId, hint: cov.hint || null } : null,
    notes,
    handoff: {
      checklist: partner.checklist,
      prefillSupported: partner.prefill.supported,
      rxIdExample: partner.rxId.example
    }
  };
}

module.exports = { recommend, MAX_OPTIONS };
