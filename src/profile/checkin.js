"use strict";
/* The app's check-in answers, in the words the screens use, turned into an engine profile.
   The screens ask in bands and plain choices ("Through my job", "$150 to $300"); the engine wants
   closed codes and numbers. Keeping the mapping here means the app and the web check-in cannot drift
   apart, and every assumption in it is written down once.

   Only the answers the match needs are accepted. Anything else is rejected by name, so answers the
   match does not use (conditions, "do you have a doctor") never reach the server by accident. */
const C = require("../constants");
const { ValidationError } = require("../errors");

const STATE_NAMES = Object.freeze({
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA", Colorado: "CO", Connecticut: "CT",
  Delaware: "DE", "District of Columbia": "DC", Florida: "FL", Georgia: "GA", Hawaii: "HI", Idaho: "ID", Illinois: "IL",
  Indiana: "IN", Iowa: "IA", Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD",
  Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS", Missouri: "MO", Montana: "MT",
  Nebraska: "NE", Nevada: "NV", "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
  "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK", Oregon: "OR", Pennsylvania: "PA",
  "Rhode Island": "RI", "South Carolina": "SC", "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT",
  Vermont: "VT", Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI", Wyoming: "WY"
});
const STATE_BY_LOWER = Object.freeze(Object.fromEntries(Object.entries(STATE_NAMES).map(([n, c]) => [n.toLowerCase(), c])));

/* Age is asked as a band. The engine only uses age to stop under 18 and, for marketplace plans, to
   price the plan search, so each band sends a mid value. */
const AGE_BANDS = Object.freeze({ under_18: 17, "18_39": 30, "40_49": 45, "50_59": 55, "60_plus": 62 });

/* "Through my job" does not tell us whether the plan is self funded. Without a carrier and a known
   coverage answer both employer types get the same rule, so fully insured is used.
   "TRICARE" is sent as Prime. No partner bills TRICARE, so this only changes the information line
   about what her own plan may cover. */
const COVERAGE = Object.freeze({
  none: "none", job: "employer_fi", marketplace: "marketplace", medicare: "medicare",
  medicaid: "medicaid", tricare: "tricare_prime", federal: "fehb"
});

const PREFER = Object.freeze({ shot: "injection", pill: "pill", none: "any" });

/* A band becomes the most she said she can spend. "Over $300" and "Not sure" set no limit. */
const BUDGET = Object.freeze({ under_150: 150, "150_300": 300, over_300: undefined, not_sure: undefined });

/* History chips that stop the flow. "none" is accepted and means no chip was picked. */
const HISTORY = Object.freeze({
  thyroid_cancer: "thyroidCancerHistory",
  pancreatitis: "pancreatitisHistory",
  eating_disorder: "eatingDisorderHistory",
  pregnant_or_nursing: "pregnant"
});

const KNOWN = Object.freeze(["state", "zip", "age", "heightFt", "heightIn", "weightLb", "prefer", "compounded", "coverage", "budget", "prepayOk", "history"]);

function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) && o[k] !== undefined && o[k] !== null && o[k] !== ""; }

/* Answers in, engine profile out. Throws ValidationError listing every problem at once.
   v1 matches weight loss only, so the goal is not asked. */
function profileFromCheckin(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new ValidationError([{ field: "answers", message: "must be an object" }]);
  const errors = [];
  const bad = (field, message) => errors.push({ field, message });
  for (const k of Object.keys(input)) if (!KNOWN.includes(k)) bad(k, "is not a known answer");

  const out = { goal: "weight" };

  if (!has(input, "state")) bad("state", "is required");
  else if (typeof input.state !== "string") bad("state", "must be a US state name or code");
  else {
    const raw = input.state.trim();
    const code = C.STATES.includes(raw.toUpperCase()) ? raw.toUpperCase() : STATE_BY_LOWER[raw.toLowerCase()];
    if (code) out.state = code; else bad("state", "must be a US state name or code");
  }

  if (has(input, "zip")) out.zip = input.zip;

  if (has(input, "age")) {
    if (Object.prototype.hasOwnProperty.call(AGE_BANDS, input.age)) out.age = AGE_BANDS[input.age];
    else bad("age", `must be one of ${Object.keys(AGE_BANDS).join(", ")}`);
  }

  const hasFt = has(input, "heightFt"), hasIn = has(input, "heightIn"), hasLb = has(input, "weightLb");
  if (hasFt || hasIn || hasLb) {
    const ft = input.heightFt, inch = hasIn ? input.heightIn : 0;
    if (!hasFt || !Number.isInteger(ft) || ft < 4 || ft > 7) bad("heightFt", "must be a whole number from 4 to 7");
    if (!Number.isInteger(inch) || inch < 0 || inch > 11) bad("heightIn", "must be a whole number from 0 to 11");
    if (!hasLb || typeof input.weightLb !== "number" || !Number.isFinite(input.weightLb) || input.weightLb < 80 || input.weightLb > 600) bad("weightLb", "must be a number from 80 to 600");
    if (Number.isInteger(ft) && Number.isInteger(inch)) out.heightIn = ft * 12 + inch;
    if (typeof input.weightLb === "number") out.weightLb = input.weightLb;
  }

  if (has(input, "prefer")) {
    if (Object.prototype.hasOwnProperty.call(PREFER, input.prefer)) out.formPref = PREFER[input.prefer];
    else bad("prefer", `must be one of ${Object.keys(PREFER).join(", ")}`);
  }

  for (const k of ["compounded", "prepayOk"]) {
    if (!has(input, k)) continue;
    if (typeof input[k] === "boolean") out[k] = input[k]; else bad(k, "must be true or false");
  }

  if (!has(input, "coverage")) out.payer = "none";
  else if (Object.prototype.hasOwnProperty.call(COVERAGE, input.coverage)) out.payer = COVERAGE[input.coverage];
  else bad("coverage", `must be one of ${Object.keys(COVERAGE).join(", ")}`);

  if (has(input, "budget")) {
    if (Object.prototype.hasOwnProperty.call(BUDGET, input.budget)) { if (BUDGET[input.budget] !== undefined) out.budgetUsd = BUDGET[input.budget]; }
    else bad("budget", `must be one of ${Object.keys(BUDGET).join(", ")}`);
  }

  if (has(input, "history")) {
    if (!Array.isArray(input.history) || input.history.length > 8) bad("history", "must be a short list");
    else {
      const picked = input.history.filter(h => h !== "none");
      if (picked.length && picked.length !== input.history.length) bad("history", "cannot mix none with another answer");
      for (const h of picked) {
        if (typeof h === "string" && Object.prototype.hasOwnProperty.call(HISTORY, h)) out[HISTORY[h]] = true;
        else bad("history", `must only hold ${[...Object.keys(HISTORY), "none"].join(", ")}`);
      }
    }
  }

  if (errors.length) throw new ValidationError(errors);
  return out;
}

/* The choices a front end may send, for GET /v1/meta. */
function checkinMeta() {
  return {
    age: Object.keys(AGE_BANDS), prefer: Object.keys(PREFER), coverage: Object.keys(COVERAGE),
    budget: Object.keys(BUDGET), history: [...Object.keys(HISTORY), "none"],
    height: { ftMin: 4, ftMax: 7, inMin: 0, inMax: 11 }, weightLb: { min: 80, max: 600 },
    states: Object.keys(STATE_NAMES)
  };
}

module.exports = { profileFromCheckin, checkinMeta, STATE_NAMES, AGE_BANDS, COVERAGE, PREFER, BUDGET, HISTORY };
