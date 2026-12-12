"use strict";
/* The "your answers, ready to copy" list shown before the user opens the partner. Pure: built from the
   profile in the user's own browser. Height and weight are shown to copy but never stored by the server. */

const PAYER_TEXT = {
  none: "No insurance", employer_sf: "Employer plan (self-funded)", employer_fi: "Employer plan", marketplace: "Marketplace (HealthCare.gov) plan",
  medicare: "Medicare with Part D", medicaid: "Medicaid", tricare_prime: "TRICARE Prime", tricare_tfl: "TRICARE For Life", fehb: "Federal employee plan (FEHB)"
};
const GOAL_TEXT = { weight: "Weight loss", diabetes: "Type 2 diabetes" };

function heightText(inches) { return `${Math.floor(inches / 12)} ft ${Math.round(inches % 12)} in`; }

function buildAnswers(profile, recommendation) {
  const rows = [
    { label: "State", value: profile.state },
    profile.zip ? { label: "ZIP code", value: profile.zip } : null,
    { label: "Insurance", value: PAYER_TEXT[profile.payer] },
    profile.issuer ? { label: "Insurer", value: profile.issuer } : null,
    { label: "Goal", value: GOAL_TEXT[profile.goal] },
    profile.heightIn ? { label: "Height", value: heightText(profile.heightIn) } : null,
    profile.weightLb ? { label: "Weight", value: `${profile.weightLb} lb` } : null,
    recommendation ? { label: "Medication to ask about", value: recommendation.drug.brand } : null
  ];
  return rows.filter(Boolean);
}

/* Query parameters the partner's own form accepts, filled from the profile. Only parameters the
   partner config lists are ever sent, and only low-sensitivity ones are allowed in that config. */
const PREFILLABLE = Object.freeze({
  state: p => p.state,
  zip: p => p.zip,
  goal: p => p.goal,
  drug: (p, rec) => rec && rec.drug.productId
});

function prefillParams(partnerPrefill, profile, recommendation) {
  const out = {};
  if (!partnerPrefill || !partnerPrefill.supported) return out;
  for (const [ours, theirs] of Object.entries(partnerPrefill.params || {})) {
    const get = PREFILLABLE[ours];
    if (!get) continue;
    const v = get(profile, recommendation);
    if (v !== undefined && v !== null && v !== "") out[theirs] = String(v);
  }
  return out;
}

module.exports = { buildAnswers, prefillParams, PREFILLABLE, heightText };
