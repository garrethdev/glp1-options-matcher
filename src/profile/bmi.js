"use strict";
const { QUALIFY } = require("../constants");
const { round2 } = require("../utils/money");

/* We never ask for BMI: people know height and weight. BMI = lb * 703 / in^2. */
function computeBmi(heightIn, weightLb) {
  if (!(heightIn > 0) || !(weightLb > 0)) return null;
  return round2((weightLb * 703) / (heightIn * heightIn));
}

/* Weight loss services generally need BMI 30, or 27 with a weight related condition.
   The service's clinician decides; we only set expectations before sending anyone. */
function qualifyBand({ goal, heightIn, weightLb }) {
  if (goal !== "weight") return { band: QUALIFY.NOT_NEEDED, bmi: null };
  const bmi = computeBmi(heightIn, weightLb);
  if (bmi === null) return { band: QUALIFY.SKIPPED, bmi: null };
  if (bmi >= 30) return { band: QUALIFY.LIKELY, bmi };
  if (bmi >= 27) return { band: QUALIFY.MAY, bmi };
  return { band: QUALIFY.UNLIKELY, bmi };
}

module.exports = { computeBmi, qualifyBand };
