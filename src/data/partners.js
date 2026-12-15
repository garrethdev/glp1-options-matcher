"use strict";
/* Telehealth partners. Only partners that are shortlisted or candidates, pay MORE than the payout floor,
   and have no FDA warning letter can be recommended (see engine/partners.js).

   Warning letter status for the five recommendable partners was searched on FDA's own warning letter
   list by brand name on 2026-12-15 (see the fda-warning-letters source). A letter issued under a legal
   company name that does not mention the brand would be missed, so recheck with each partner's legal
   name before launch. The excluded partners still rest on third-party trackers.

   Every payout and price here is unverified: reported by affiliate networks and third-party pages.
   Affiliate links are placeholders until each program approves the account.
   `prefill` lists query parameters the partner's form is known to accept. None are confirmed yet,
   so real partners list none; the mock partner used in the demo accepts a few. */

const CHECKLIST_TELEHEALTH = [
  "Create an account with your email",
  "Answer the medical questions (about 10 minutes)",
  "Upload a photo ID and, on some services, a selfie",
  "Read and accept the service's consent and terms yourself",
  "Enter your payment card on the service's own checkout",
  "Wait for a clinician to review, usually 1 to 3 days",
  "Look for an email with your prescription or order ID, then come back here and paste it"
];

const RX_ID = { pattern: "^[A-Za-z0-9][A-Za-z0-9-]{3,39}$", example: "RX-12345" };

module.exports = [
  {
    id: "noom-med", name: "Noom Med", status: "shortlist",
    payout: { lowUsd: 160, highUsd: 160, network: "FlexOffers", verified: false },
    warningLetter: { status: "none_found", date: null, checked: "2026-12-15", source: "fda-warning-letters" },
    billsInsurance: true, acceptedPayers: ["employer_sf", "employer_fi", "marketplace", "fehb", "medicare"],
    statesExcluded: [],
    affiliateUrl: "https://partners.example/noom-med?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} },
    checklist: [...CHECKLIST_TELEHEALTH.slice(0, 4), "Tell them your insurance so they can check coverage", ...CHECKLIST_TELEHEALTH.slice(4)],
    rxId: RX_ID, source: "affiliate-listings",
    notes: "Membership fee figures conflict between sources ($39 then $99 a month, or $69 then $297 per 3 months). Which drugs the payout covers is unconfirmed."
  },
  {
    id: "shed", name: "Shed", status: "shortlist",
    payout: { lowUsd: 350, highUsd: 350, network: "Katalys", verified: false },
    warningLetter: { status: "none_found", date: null, checked: "2026-12-15", source: "fda-warning-letters" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/shed?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} },
    checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings",
    notes: "Upfront fees and brand pen prices not published in what was reviewed."
  },
  {
    id: "yucca", name: "Yucca Health", status: "shortlist",
    payout: { lowUsd: 400, highUsd: 400, network: "Katalys", verified: false },
    warningLetter: { status: "none_found", date: null, checked: "2026-12-15", source: "fda-warning-letters" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/yucca?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} },
    checklist: [...CHECKLIST_TELEHEALTH.slice(0, 4), "Choose the 6 month plan to get this price", ...CHECKLIST_TELEHEALTH.slice(4)],
    rxId: RX_ID, source: "affiliate-listings",
    notes: "Listed price requires a 6 month plan. Total billed upfront not confirmed."
  },
  {
    id: "trimrx", name: "TrimRx", status: "shortlist",
    payout: { lowUsd: 100, highUsd: 300, network: "multiple", verified: false },
    warningLetter: { status: "none_found", date: null, checked: "2026-12-15", source: "fda-warning-letters" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/trimrx?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} },
    checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings",
    notes: "One network lists $300 per sale, another $100 per card submit. Ongoing price conflicts ($199 flat or $299 after month one)."
  },
  {
    id: "embody", name: "Embody", status: "candidate",
    payout: { lowUsd: 150, highUsd: 200, network: "Katalys", verified: false },
    warningLetter: { status: "none_found", date: null, checked: "2026-12-15", source: "fda-warning-letters" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/embody?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} },
    checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings",
    notes: "Fifth slot by default. Payout only clears the floor at the high end of its range. No FDA warning letter found under its brand name on 2026-12-15; its legal company name is not confirmed."
  },
  {
    id: "fridays", name: "Fridays", status: "candidate",
    payout: { lowUsd: 160, highUsd: 400, network: "Katalys", verified: false },
    warningLetter: { status: "letter", date: "2026-11" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/fridays?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} },
    checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings",
    notes: "In the November 2026 warning letter batch per trackers."
  },
  {
    id: "skinnyrx", name: "SkinnyRx", status: "excluded",
    payout: { lowUsd: 500, highUsd: 500, network: "Katalys", verified: false },
    warningLetter: { status: "letter", date: "2026-02" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/skinnyrx?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} }, checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings", notes: ""
  },
  {
    id: "medvi", name: "MEDVi", status: "excluded",
    payout: { lowUsd: 228, highUsd: 228, network: "Katalys", verified: false },
    warningLetter: { status: "letter", date: "2026-02" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: ["MS", "ND"],
    affiliateUrl: "https://partners.example/medvi?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} }, checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings", notes: ""
  },
  {
    id: "directmeds", name: "DirectMeds", status: "excluded",
    payout: { lowUsd: 280, highUsd: 325, network: "Katalys", verified: false },
    warningLetter: { status: "letter", date: "2025-09" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/directmeds?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} }, checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings", notes: ""
  },
  {
    id: "sprout", name: "Sprout Health", status: "excluded",
    payout: { lowUsd: 125, highUsd: 250, network: "Katalys", verified: false },
    warningLetter: { status: "letter", date: "2025-09" },
    billsInsurance: false, acceptedPayers: [], statesExcluded: [],
    affiliateUrl: "https://partners.example/sprout?aff=PLACEHOLDER",
    prefill: { supported: false, params: {} }, checklist: CHECKLIST_TELEHEALTH, rxId: RX_ID, source: "affiliate-listings", notes: ""
  }
];
