"use strict";
/* One row per product. `type` is brand (FDA approved) or compounded. Keyed by molecule, not "peptide":
   orforglipron is a small molecule. */

module.exports = [
  { id: "wegovy-pen", brand: "Wegovy pen", molecule: "semaglutide", form: "injection", type: "brand", goals: ["weight"], source: "fda-label" },
  { id: "wegovy-pill", brand: "Wegovy pill", molecule: "semaglutide", form: "pill", type: "brand", goals: ["weight"], source: "fda-label" },
  { id: "zepbound", brand: "Zepbound", molecule: "tirzepatide", form: "injection", type: "brand", goals: ["weight"], source: "fda-label" },
  { id: "foundayo", brand: "Foundayo", molecule: "orforglipron", form: "pill", type: "brand", goals: ["weight"], source: "fda-label" },
  { id: "ozempic-pen", brand: "Ozempic pen", molecule: "semaglutide", form: "injection", type: "brand", goals: ["diabetes"], source: "fda-label" },
  { id: "ozempic-pill", brand: "Ozempic pill", molecule: "semaglutide", form: "pill", type: "brand", goals: ["diabetes"], source: "fda-label" },
  { id: "mounjaro", brand: "Mounjaro", molecule: "tirzepatide", form: "injection", type: "brand", goals: ["diabetes"], source: "fda-label" },
  { id: "comp-sema", brand: "Compounded semaglutide", molecule: "semaglutide", form: "injection", type: "compounded", goals: ["weight"], source: "research-chat-2026-12" },
  { id: "comp-tirz", brand: "Compounded tirzepatide", molecule: "tirzepatide", form: "injection", type: "compounded", goals: ["weight"], source: "research-chat-2026-12" }
];
