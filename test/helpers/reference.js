"use strict";
/* A second, deliberately plain implementation of the decision, sharing no engine code.
   Randomized tests require the engine and this to agree on every case. If both were written from
   the same misreading they would agree and be wrong; the hand-checked sample users guard that. */

function matchesScope(rule, f, date) {
  if (rule.from && date < rule.from) return false;
  if (rule.to && date > rule.to) return false;
  for (const k of Object.keys(rule.scope)) {
    const want = Array.isArray(rule.scope[k]) ? rule.scope[k] : [rule.scope[k]];
    if (want.length === 0) continue;
    const have = f[k];
    if (have === undefined || have === null) return false;
    const ci = k === "issuer" || k === "county" || k === "carrier";
    let ok = false;
    for (const w of want) if (ci ? String(w).toLowerCase() === String(have).toLowerCase() : w === have) ok = true;
    if (!ok) return false;
  }
  return true;
}

function count(rule) {
  let n = 0;
  for (const k of Object.keys(rule.scope)) {
    const v = rule.scope[k];
    if (Array.isArray(v) ? v.length : v !== undefined && v !== null && v !== "") n++;
  }
  return n;
}

function best(rules) {
  const sorted = rules.slice().sort((a, b) => count(b) - count(a) || (a.verified < b.verified ? 1 : a.verified > b.verified ? -1 : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return sorted[0] || null;
}

function refCoverage(p, catalog, extra, county, date) {
  const out = {};
  for (const prod of catalog.products) {
    if (prod.type !== "brand" || prod.goals.indexOf(p.goal) < 0) continue;
    if (p.payer === "none") { out[prod.id] = { status: "no_plan" }; continue; }
    const f = { payer: p.payer, state: p.state, carrier: p.carrier, employerSize: p.employerSize, planCoverage: p.planCoverage, goal: p.goal, partD2026Filled: p.partD2026Filled, issuer: p.issuer, county, product: prod.id };
    const w = best([...catalog.rules, ...extra].filter(r => r.effect !== "set_price" && matchesScope(r, f, date)));
    if (!w) out[prod.id] = { status: "unknown" };
    else if (w.effect === "allow") out[prod.id] = { status: "covered", channel: w.channel, copay: w.copayUsd, rule: w.id };
    else if (w.effect === "block") out[prod.id] = { status: "blocked", rule: w.id };
    else out[prod.id] = { status: "unknown", rule: w.id };
  }
  return out;
}

function refRecommend(p, catalog, { extra = [], county, date, cfg }) {
  if (p.pregnant || p.thyroidCancerHistory) return { status: "see_doctor" };
  if (p.pancreatitisHistory || p.eatingDisorderHistory) return { status: "see_doctor" };
  if (p.age !== undefined && p.age < 18) return { status: "under_age" };
  if (p.goal === "weight" && p.heightIn && p.weightLb) {
    const bmi = Math.round(p.weightLb * 703 / (p.heightIn * p.heightIn) * 100) / 100;
    if (bmi < 27) return { status: "unlikely_to_qualify" };
  }
  const cov = refCoverage(p, catalog, extra, county, date);
  const all = [...catalog.rules, ...extra];
  const cands = [];
  for (const o of catalog.offers) {
    if (o.kind === "direct") continue;
    const pt = catalog.partners.find(x => x.id === o.partner);
    const pr = catalog.products.find(x => x.id === o.product);
    if (pt.status === "excluded" || pt.warningLetter.status === "letter") continue;
    if (pt.warningLetter.status === "not_checked" && !cfg.allowUncheckedWarning) continue;
    const payout = cfg.payoutBasis === "low" ? pt.payout.lowUsd : pt.payout.highUsd;
    if (!(payout > cfg.minPayoutUsd)) continue;
    if ((o.from && date < o.from) || (o.to && date > o.to)) continue;
    if (pt.statesExcluded.indexOf(p.state) >= 0) continue;
    if (pr.goals.indexOf(p.goal) < 0) continue;
    if (pr.type === "compounded" && !p.compounded) continue;
    if (p.formPref !== "any" && pr.form !== p.formPref) continue;
    if (p.drugPref !== "any" && pr.molecule !== p.drugPref) continue;
    const f = { payer: p.payer, state: p.state, county, carrier: p.carrier, issuer: p.issuer, employerSize: p.employerSize, planCoverage: p.planCoverage, goal: p.goal, partD2026Filled: p.partD2026Filled, product: o.product, partner: o.partner, offer: o.id };
    const scoped = all.filter(r => (r.scope.partner || r.scope.offer) && matchesScope(r, f, date));
    const blk = best(scoped.filter(r => r.effect !== "set_price"));
    if (blk && blk.effect === "block") continue;
    const sp = best(scoped.filter(r => r.effect === "set_price"));
    const c = cov[o.product];
    let route = "cash", drugFirst = o.drugFirstUsd, drugMonthly = o.drugMonthlyUsd;
    if (c && c.status === "covered" && pt.acceptedPayers.indexOf(p.payer) >= 0 && o.routes.indexOf(c.channel) >= 0) {
      route = c.channel;
      drugFirst = drugMonthly = c.copay === null ? cfg.planCopayEstimateUsd : c.copay;
    } else if (sp) { drugFirst = drugMonthly = sp.priceUsd; }
    if (drugFirst === null || drugMonthly === null) continue;
    const monthly = Math.round((drugMonthly + o.feeMonthlyUsd) * 100) / 100;
    const first = Math.round((drugFirst + o.feeFirstUsd) * 100) / 100;
    if (p.budgetUsd !== undefined && monthly > p.budgetUsd) continue;
    if (o.commitMonths > 1 && !p.prepayOk) continue;
    cands.push({ offer: o.id, partner: o.partner, route, monthly, first, year: Math.round((first + 11 * monthly) * 100) / 100 });
  }
  cands.sort((a, b) => a.year - b.year || (a.partner < b.partner ? -1 : a.partner > b.partner ? 1 : 0) || (a.offer < b.offer ? -1 : a.offer > b.offer ? 1 : 0));
  if (!cands.length) return { status: "no_match", coverage: cov };
  return { status: "recommended", ...cands[0], coverage: cov, top: cands.slice(0, 3).map(c => c.offer) };
}

module.exports = { refRecommend, refCoverage };
