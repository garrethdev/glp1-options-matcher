"use strict";
const { round2 } = require("../utils/money");

/* Prices one offer on one route. upfrontFeeUsd is display only: the non-drug fees due before the first fill,
   already counted inside firstMonthUsd. yearCostUsd is the ranking key.
   Prices one offer on one route. drugOverrideUsd comes from a set_price rule (cash route only). */
function priceOffer(offer, route, { copayUsd = null, drugOverrideUsd, cfg }) {
  let drugFirst, drugMonthly, copayEstimated = false;
  if (route === "cash") {
    drugFirst = drugOverrideUsd ?? offer.drugFirstUsd;
    drugMonthly = drugOverrideUsd ?? offer.drugMonthlyUsd;
  } else {
    copayEstimated = copayUsd === null;
    drugFirst = drugMonthly = copayEstimated ? cfg.planCopayEstimateUsd : copayUsd;
  }
  if (drugFirst === null || drugMonthly === null) return { known: false };
  const firstMonthUsd = round2(drugFirst + offer.feeFirstUsd);
  const monthlyUsd = round2(drugMonthly + offer.feeMonthlyUsd);
  return {
    known: true,
    route,
    drugMonthlyUsd: drugMonthly,
    firstMonthUsd,
    monthlyUsd,
    upfrontFeeUsd: offer.upfrontFeeUsd,
    billedUpfrontUsd: offer.commitMonths > 1 ? round2(drugMonthly * offer.commitMonths) : null,
    commitMonths: offer.commitMonths,
    yearCostUsd: round2(firstMonthUsd + 11 * monthlyUsd),
    copayEstimated
  };
}

module.exports = { priceOffer };
