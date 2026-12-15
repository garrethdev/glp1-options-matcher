"use strict";
/* Where each row came from. Every product, offer, rule and partner names one of these.
   Figures from third-party listings are unverified until a person checks the partner's own checkout
   and affiliate terms; `verified` flags on partners and offers track that. */

module.exports = [
  { id: "fda-label", name: "FDA approved labeling for each brand product", kind: "regulator", checked: "2026-12-11" },
  { id: "research-chat-2026-12", name: "Research notes from the design chat (Dec 2026): third-party trackers and affiliate network listings", kind: "third_party", checked: "2026-12-11" },
  { id: "affiliate-listings", name: "Affiliate network listings (reported payouts, unverified)", kind: "third_party", checked: "2026-12-11" },
  { id: "partner-pages", name: "Partner marketing and pricing pages as summarized in research (not checkout-verified)", kind: "third_party", checked: "2026-12-11" },
  { id: "fda-warning-letters", name: "FDA warning letters list on fda.gov, searched by brand name (a letter under another legal name would be missed)", kind: "regulator", checked: "2026-12-15" },
  { id: "fda-warning-trackers", name: "Third-party trackers of FDA warning letters (not FDA's own list)", kind: "third_party", checked: "2026-12-11" },
  { id: "cms-bridge", name: "CMS Medicare GLP-1 Bridge program terms", kind: "regulator", checked: "2026-12-11" },
  { id: "state-medicaid", name: "State Medicaid program notices", kind: "regulator", checked: "2026-12-11" },
  { id: "carrier-policies", name: "Carrier and employer plan policy summaries", kind: "third_party", checked: "2026-12-11" },
  { id: "tricare", name: "TRICARE pharmacy coverage notices", kind: "regulator", checked: "2026-12-11" },
  { id: "mktapi", name: "CMS Marketplace API, drugs/covered (https://developer.cms.gov/marketplace-api/)", kind: "api", checked: "2026-12-11" },
  { id: "mktapi-snapshot", name: "CMS Marketplace API results recorded on 2026-12-11 for eight counties", kind: "api_snapshot", checked: "2026-12-11" },
  { id: "manufacturer-direct", name: "Manufacturer self-pay programs (LillyDirect, NovoCare), as reported by public trackers", kind: "third_party", checked: "2026-12-11" },
  { id: "demo-assumption", name: "Demo assumption, needs confirming", kind: "assumption", checked: "2026-12-12" }
];
