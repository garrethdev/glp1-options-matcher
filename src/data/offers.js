"use strict";
/* One row per partner and product. Prices are monthly in USD.
   drugFirstUsd / drugMonthlyUsd: cash price of the drug in month one and after.
   feeFirstUsd / feeMonthlyUsd: membership or platform fees in month one and after.
   upfrontFeeUsd: non-drug fees charged before the first fill. null = not published.
   commitMonths: months that must be bought at once to get this price (1 = month to month).
   routes: which ways of paying this offer supports. "plan" and "bridge" only work when the user's
   coverage says the product is covered on that channel AND the partner accepts the user's payer.
   kind "direct" rows are not partners: they are shown only as cheaper-option information. */

const NOOM_FEES = { feeFirstUsd: 39, feeMonthlyUsd: 99, upfrontFeeUsd: 39 };

module.exports = [
  { id: "noom-foundayo", partner: "noom-med", product: "foundayo", drugFirstUsd: 149, drugMonthlyUsd: 149, ...NOOM_FEES, commitMonths: 1, routes: ["cash", "plan", "bridge"], verified: false, source: "partner-pages" },
  { id: "noom-wegovy-pill", partner: "noom-med", product: "wegovy-pill", drugFirstUsd: 149, drugMonthlyUsd: 149, ...NOOM_FEES, commitMonths: 1, routes: ["cash", "plan", "bridge"], verified: false, source: "partner-pages" },
  { id: "noom-zepbound", partner: "noom-med", product: "zepbound", drugFirstUsd: 299, drugMonthlyUsd: 299, ...NOOM_FEES, commitMonths: 1, routes: ["cash", "plan", "bridge"], verified: false, source: "partner-pages" },

  { id: "shed-comp-sema", partner: "shed", product: "comp-sema", drugFirstUsd: 159, drugMonthlyUsd: 159, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: null, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "shed-comp-tirz", partner: "shed", product: "comp-tirz", drugFirstUsd: 239, drugMonthlyUsd: 239, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: null, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "shed-wegovy-pen", partner: "shed", product: "wegovy-pen", drugFirstUsd: null, drugMonthlyUsd: null, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: null, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "shed-zepbound", partner: "shed", product: "zepbound", drugFirstUsd: null, drugMonthlyUsd: null, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: null, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },

  { id: "yucca-comp-sema", partner: "yucca", product: "comp-sema", drugFirstUsd: 146, drugMonthlyUsd: 146, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 6, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "yucca-comp-tirz", partner: "yucca", product: "comp-tirz", drugFirstUsd: 258, drugMonthlyUsd: 258, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 6, routes: ["cash"], verified: false, source: "partner-pages" },

  { id: "trimrx-comp-sema", partner: "trimrx", product: "comp-sema", drugFirstUsd: 199, drugMonthlyUsd: 199, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "trimrx-comp-tirz", partner: "trimrx", product: "comp-tirz", drugFirstUsd: 349, drugMonthlyUsd: 349, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },

  { id: "embody-comp-sema", partner: "embody", product: "comp-sema", drugFirstUsd: 79, drugMonthlyUsd: 79, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },

  { id: "fridays-comp-sema", partner: "fridays", product: "comp-sema", drugFirstUsd: 249, drugMonthlyUsd: 249, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "fridays-comp-tirz", partner: "fridays", product: "comp-tirz", drugFirstUsd: 359, drugMonthlyUsd: 359, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "skinnyrx-comp-sema", partner: "skinnyrx", product: "comp-sema", drugFirstUsd: 99, drugMonthlyUsd: 199, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "skinnyrx-comp-tirz", partner: "skinnyrx", product: "comp-tirz", drugFirstUsd: 299, drugMonthlyUsd: 299, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "medvi-comp-sema", partner: "medvi", product: "comp-sema", drugFirstUsd: 179, drugMonthlyUsd: 299, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "directmeds-comp-sema", partner: "directmeds", product: "comp-sema", drugFirstUsd: 297, drugMonthlyUsd: 297, feeFirstUsd: 49, feeMonthlyUsd: 49, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },
  { id: "sprout-comp-sema", partner: "sprout", product: "comp-sema", drugFirstUsd: null, drugMonthlyUsd: null, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: null, commitMonths: 1, routes: ["cash"], verified: false, source: "partner-pages" },

  /* Not partners. Information only, so users can see when something cheaper exists. */
  { id: "direct-foundayo", kind: "direct", partner: null, seller: "LillyDirect", product: "foundayo", drugFirstUsd: 149, drugMonthlyUsd: 149, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "manufacturer-direct" },
  { id: "direct-wegovy-pill", kind: "direct", partner: null, seller: "NovoCare", product: "wegovy-pill", drugFirstUsd: 149, drugMonthlyUsd: 149, feeFirstUsd: 0, feeMonthlyUsd: 0, upfrontFeeUsd: 0, commitMonths: 1, routes: ["cash"], verified: false, source: "manufacturer-direct" }
];
