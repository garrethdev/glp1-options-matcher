"use strict";
/* Profile validation. The only door into the engine: every field is checked and normalized here,
   defaults are filled in, unknown fields are rejected, and every problem is reported at once. */
const C = require("../constants");
const { ValidationError } = require("../errors");
const { isIsoDate } = require("../utils/dates");

const CARRIERS = Object.freeze(["caremark", "express_scripts", "optumrx", "kaiser", "bcbsma", "bcbsmi", "uhc", "aetna", "cigna", "fep", "other"]);

/* field -> validator(value) returning [normalizedValue] or an error string.
   `def` is the default when the field is missing. */
const FIELDS = {
  state: { required: true, check: v => typeof v === "string" && C.STATES.includes(v.toUpperCase()) ? [v.toUpperCase()] : "must be a US state code" },
  zip: { check: v => typeof v === "string" && /^\d{5}$/.test(v) ? [v] : "must be 5 digits" },
  payer: { required: true, check: oneOf(C.PAYERS) },
  goal: { required: true, check: oneOf(C.GOALS) },
  carrier: { check: oneOf(CARRIERS) },
  issuer: { check: v => typeof v === "string" && v.trim().length > 0 && v.length <= 80 ? [v.trim()] : "must be 1 to 80 characters" },
  planCoverage: { def: "unknown", check: oneOf(C.YES_NO_UNKNOWN) },
  employerSize: { def: "unknown", check: oneOf(C.EMPLOYER_SIZES) },
  partD2026Filled: { def: "unknown", check: oneOf(C.YES_NO_UNKNOWN) },
  formPref: { def: "any", check: oneOf(C.FORM_PREFS) },
  drugPref: { def: "any", check: oneOf(C.DRUG_PREFS) },
  compounded: { def: false, check: boolean },
  prepayOk: { def: false, check: boolean },
  budgetUsd: { check: range(0, 5000) },
  heightIn: { check: range(48, 96) },
  weightLb: { check: range(70, 800) },
  age: { check: v => Number.isInteger(v) && v >= 0 && v <= 120 ? [v] : "must be a whole number 0 to 120" },
  incomeUsd: { check: range(0, 10000000) },
  pregnant: { def: false, check: boolean },
  thyroidCancerHistory: { def: false, check: boolean },
  pancreatitisHistory: { def: false, check: boolean },
  eatingDisorderHistory: { def: false, check: boolean },
  date: { check: v => isIsoDate(v) ? [v] : "must be YYYY-MM-DD" }
};

function oneOf(list) { return v => list.includes(v) ? [v] : `must be one of ${list.join(", ")}`; }
function boolean(v) { return typeof v === "boolean" ? [v] : "must be true or false"; }
function range(min, max) { return v => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? [v] : `must be a number from ${min} to ${max}`; }

/* Validates and normalizes a profile. Reports every problem at once. Unknown fields are rejected,
   so a typo never silently becomes "not provided". */
function parseProfile(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError([{ field: "profile", message: "must be an object" }]);
  const errors = [];
  const out = {};
  for (const key of Object.keys(input)) if (!FIELDS[key]) errors.push({ field: key, message: "is not a known field" });
  for (const [key, spec] of Object.entries(FIELDS)) {
    const v = input[key];
    if (v === undefined || v === null || v === "") {
      if (spec.required) errors.push({ field: key, message: "is required" });
      else if (spec.def !== undefined) out[key] = spec.def;
      continue;
    }
    const r = spec.check(v);
    if (Array.isArray(r)) out[key] = r[0];
    else errors.push({ field: key, message: r });
  }
  if (!errors.length) {
    if (out.carrier && !C.EMPLOYER_PAYERS.includes(out.payer) && out.payer !== "fehb") errors.push({ field: "carrier", message: "only applies to employer and federal plans" });
    if (out.issuer && out.payer !== "marketplace") errors.push({ field: "issuer", message: "only applies to marketplace plans" });
    if ((out.heightIn === undefined) !== (out.weightLb === undefined)) errors.push({ field: out.heightIn === undefined ? "heightIn" : "weightLb", message: "height and weight go together" });
  }
  if (errors.length) throw new ValidationError(errors);
  return Object.freeze(out);
}

module.exports = { parseProfile, FIELDS, CARRIERS };
