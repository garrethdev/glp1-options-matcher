"use strict";
const { ValidationError } = require("../errors");

/* Prescription or order IDs are only checked for shape: the partner is the source of truth. */
function normalizeRxId(raw, partner) {
  const value = typeof raw === "string" ? raw.trim() : "";
  const re = new RegExp(partner.rxId.pattern);
  if (!value || !re.test(value)) throw new ValidationError([{ field: "rxId", message: `does not look like a ${partner.name} prescription or order ID (for example ${partner.rxId.example})` }]);
  return value.toUpperCase();
}

module.exports = { normalizeRxId };
