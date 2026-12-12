"use strict";
const C = require("../constants");
const { isIsoDate } = require("../utils/dates");
const { asArray } = require("../utils/collections");

/* Checks the whole catalog and returns a list of problems. Empty list = valid.
   Run at load, so a typo in a row fails the process, not a user's answer. */
function validateCatalog({ products, partners, offers, rules, sources }) {
  const problems = [];
  const sourceIds = new Set(sources.map(s => s.id));
  const productIds = new Set(products.map(p => p.id));
  const partnerIds = new Set(partners.map(p => p.id));
  const offerIds = new Set(offers.map(o => o.id));
  const dupes = (list, label) => {
    const seen = new Set();
    for (const r of list) { if (seen.has(r.id)) problems.push(`${label} ${r.id}: duplicate id`); seen.add(r.id); }
  };
  [[products, "product"], [partners, "partner"], [offers, "offer"], [rules, "rule"], [sources, "source"]].forEach(([l, n]) => dupes(l, n));

  const needSource = (row, label) => { if (!sourceIds.has(row.source)) problems.push(`${label} ${row.id}: unknown source "${row.source}"`); };
  const price = (v, label, field) => {
    if (v === null) return;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) problems.push(`${label}: ${field} must be a non-negative number or null`);
  };

  for (const p of products) {
    if (!C.MOLECULES.includes(p.molecule)) problems.push(`product ${p.id}: unknown molecule "${p.molecule}"`);
    if (!C.FORMS.includes(p.form)) problems.push(`product ${p.id}: unknown form "${p.form}"`);
    if (!["brand", "compounded"].includes(p.type)) problems.push(`product ${p.id}: type must be brand or compounded`);
    if (!asArray(p.goals).length || !p.goals.every(g => C.GOALS.includes(g))) problems.push(`product ${p.id}: bad goals`);
    needSource(p, "product");
  }

  for (const p of partners) {
    const label = `partner ${p.id}`;
    if (!C.PARTNER_STATUSES.includes(p.status)) problems.push(`${label}: bad status "${p.status}"`);
    if (!p.payout || !(p.payout.lowUsd <= p.payout.highUsd)) problems.push(`${label}: payout low must be <= high`);
    if (!p.warningLetter || !C.WARNING_LETTER.includes(p.warningLetter.status)) problems.push(`${label}: bad warning letter status`);
    if (!asArray(p.acceptedPayers).every(x => C.PAYERS.includes(x))) problems.push(`${label}: unknown accepted payer`);
    if (!asArray(p.statesExcluded).every(s => C.STATES.includes(s))) problems.push(`${label}: unknown excluded state`);
    if (typeof p.affiliateUrl !== "string" || !/^https:\/\//.test(p.affiliateUrl)) problems.push(`${label}: affiliateUrl must be https`);
    if (!Array.isArray(p.checklist) || !p.checklist.length) problems.push(`${label}: checklist required`);
    try { new RegExp(p.rxId.pattern); } catch { problems.push(`${label}: bad rxId pattern`); }
    needSource(p, "partner");
  }

  for (const o of offers) {
    const label = `offer ${o.id}`;
    if (!productIds.has(o.product)) problems.push(`${label}: unknown product "${o.product}"`);
    if (o.kind === "direct") { if (o.partner !== null) problems.push(`${label}: direct offers have no partner`); }
    else if (!partnerIds.has(o.partner)) problems.push(`${label}: unknown partner "${o.partner}"`);
    for (const f of ["drugFirstUsd", "drugMonthlyUsd", "feeFirstUsd", "feeMonthlyUsd", "upfrontFeeUsd"]) price(o[f], label, f);
    if (!Number.isInteger(o.commitMonths) || o.commitMonths < 1 || o.commitMonths > 12) problems.push(`${label}: commitMonths must be 1 to 12`);
    if (!asArray(o.routes).length || !o.routes.every(r => C.ROUTES.includes(r))) problems.push(`${label}: bad routes`);
    for (const f of ["from", "to"]) if (o[f] !== undefined && !isIsoDate(o[f])) problems.push(`${label}: bad ${f} date`);
    needSource(o, "offer");
  }

  for (const r of rules) {
    const label = `rule ${r.id}`;
    if (!C.EFFECTS.includes(r.effect)) problems.push(`${label}: unknown effect "${r.effect}"`);
    if (!r.scope || typeof r.scope !== "object") { problems.push(`${label}: scope required`); continue; }
    for (const k of Object.keys(r.scope)) if (!C.SCOPE_FIELDS.includes(k)) problems.push(`${label}: unknown scope field "${k}"`);
    for (const pr of asArray(r.scope.product)) if (!productIds.has(pr)) problems.push(`${label}: unknown product "${pr}"`);
    for (const pa of asArray(r.scope.payer)) if (!C.PAYERS.includes(pa)) problems.push(`${label}: unknown payer "${pa}"`);
    for (const st of asArray(r.scope.state)) if (!C.STATES.includes(st)) problems.push(`${label}: unknown state "${st}"`);
    for (const of of asArray(r.scope.offer)) if (!offerIds.has(of)) problems.push(`${label}: unknown offer "${of}"`);
    for (const pt of asArray(r.scope.partner)) if (!partnerIds.has(pt)) problems.push(`${label}: unknown partner "${pt}"`);
    if (r.effect === "allow") {
      if (!["plan", "bridge"].includes(r.channel)) problems.push(`${label}: allow needs channel plan or bridge`);
      if (r.copayUsd !== null && !(typeof r.copayUsd === "number" && r.copayUsd >= 0)) problems.push(`${label}: copayUsd must be a number or null`);
    }
    if (r.effect === "require" && (!r.fact || !r.hint)) problems.push(`${label}: require needs fact and hint`);
    if (r.effect === "set_price" && !(typeof r.priceUsd === "number" && r.priceUsd >= 0)) problems.push(`${label}: set_price needs priceUsd`);
    if (r.effect === "set_price" && !r.scope.offer && !r.scope.partner) problems.push(`${label}: set_price must scope an offer or partner`);
    for (const f of ["from", "to"]) if (r[f] !== undefined && !isIsoDate(r[f])) problems.push(`${label}: bad ${f} date`);
    if (r.from && r.to && r.from > r.to) problems.push(`${label}: from is after to`);
    if (!isIsoDate(r.verified)) problems.push(`${label}: verified date required`);
    if (typeof r.text !== "string" || !r.text) problems.push(`${label}: text required`);
    needSource(r, "rule");
  }
  return problems;
}

module.exports = { validateCatalog };
