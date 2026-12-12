"use strict";
/* Every sentence a user can see from the engine. Kept in one place so the copy test can check them. */

const PAYER_LABEL = {
  none: "no insurance", employer_sf: "your employer plan", employer_fi: "your employer plan", marketplace: "your marketplace plan",
  medicare: "Medicare", medicaid: "Medicaid", tricare_prime: "TRICARE", tricare_tfl: "TRICARE For Life", fehb: "your federal plan"
};

const MESSAGES = {
  disclosure: "We may earn a commission if you sign up through our link. Partners that pay us are the only services we recommend, and we rank them by your cost.",
  seeDoctor: "Based on your answers, talk with your own doctor before starting a GLP-1. We are not recommending a service.",
  underAge: "These services are for adults 18 and over.",
  unlikely: "Based on your height and weight, you are unlikely to qualify for a weight loss prescription. Most services need a BMI of 27 or higher.",
  noMatch: "None of our partner services fits your answers right now.",
  qualify: {
    likely: "Based on your height and weight, you are likely to qualify.",
    may: "You may qualify if you have a weight related health condition. The service's clinician decides.",
    skipped: "The service's clinician will confirm whether you qualify.",
    not_needed: ""
  },
  routeNote: {
    plan: "Price assumes your plan covers it. The service will confirm your coverage.",
    bridge: "Price uses the Medicare GLP-1 Bridge copay of $50 for the drug. The service will confirm you are eligible.",
    cash: "Self-pay price. Your insurance is not used."
  },
  coverageCheck: "This service can check whether your plan covers it, which could lower your cost.",
  copayUnknown: "Your plan sets the drug copay, so the monthly figure uses an estimate.",
  upfrontUnknown: "The service has not published its upfront fee.",
  prepay: months => `This price needs a ${months} month plan paid upfront.`,
  unverified: "Prices come from public listings and are not yet confirmed at the service's checkout.",
  warningUnchecked: "We have not yet checked this service against FDA warning letters.",
  compounded: "Compounded drugs are not FDA approved. Federal rules on compounding are changing.",
  cheaperCovered: (who, brands, copay) => `${who} may cover ${brands} for about $${copay} a month at your own pharmacy.`,
  cheaperCoveredUnknown: (who, brands) => `${who} may cover ${brands}. Your cost would be your plan's copay.`,
  cheaperDirect: (brands, price) => `You can also buy ${brands} direct from the maker for about $${price} a month, without a telehealth membership.`,
  budget: lowest => `The lowest monthly price that fits your other answers is $${lowest}.`,
  payerLabel: p => PAYER_LABEL[p] || "your plan"
};

function capitalize(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
function joinOr(list) { return list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} or ${list[list.length - 1]}`; }

module.exports = { MESSAGES, capitalize, joinOr };
