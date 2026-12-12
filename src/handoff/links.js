"use strict";
/* Where "Open <partner>" goes. In mock mode every partner points at the local mock partner page,
   so the whole flow can be tested without touching a real telehealth site. */

const MOCK_PREFILL = Object.freeze({ supported: true, params: { state: "state", goal: "goal", drug: "drug" } });

function partnerPrefill(partner, mode) { return mode === "mock" ? MOCK_PREFILL : partner.prefill; }

function partnerUrl(partner, { mode, baseUrl = "", handoffId, params = {} }) {
  const allowed = new Set(Object.values(partnerPrefill(partner, mode).params || {}));
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (allowed.has(k)) query.set(k, v);
  if (mode === "mock") {
    query.set("partner", partner.id);
    if (handoffId) query.set("ref", handoffId);
    return `${baseUrl}/mock-partner.html?${query}`;
  }
  const url = new URL(partner.affiliateUrl);
  for (const [k, v] of query) url.searchParams.set(k, v);
  return url.toString();
}

module.exports = { partnerUrl, partnerPrefill, MOCK_PREFILL };
