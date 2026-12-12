"use strict";
const { REASONS } = require("../constants");

/* Can this partner be recommended at all? Independent of any user.
   Payout gates eligibility only. It is never used to rank. */
function partnerEligibility(partner, cfg) {
  if (!partner) return { ok: false, reason: REASONS.NOT_PARTNER };
  if (partner.status === "excluded") return { ok: false, reason: REASONS.PARTNER_STATUS };
  if (partner.warningLetter.status === "letter") return { ok: false, reason: REASONS.WARNING_LETTER };
  if (partner.warningLetter.status === "not_checked" && !cfg.allowUncheckedWarning) return { ok: false, reason: REASONS.WARNING_LETTER };
  const payoutUsd = cfg.payoutBasis === "low" ? partner.payout.lowUsd : partner.payout.highUsd;
  if (!(payoutUsd > cfg.minPayoutUsd)) return { ok: false, reason: REASONS.PAYOUT_BELOW_MIN, payoutUsd };
  return { ok: true, payoutUsd };
}

function eligiblePartners(catalog, cfg) {
  return catalog.partners.filter(p => partnerEligibility(p, cfg).ok).map(p => p.id);
}

module.exports = { partnerEligibility, eligiblePartners };
