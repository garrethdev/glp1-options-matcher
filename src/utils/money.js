"use strict";

/* Round to cents without float drift. */
function round2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }

function sum(values) { return round2(values.reduce((a, b) => a + (b || 0), 0)); }

/* "$149", "$1,752", "$24.50". Null means unknown. */
function formatUsd(n) {
  if (n === null || n === undefined) return "Not published";
  const fixed = Number.isInteger(n) ? n.toFixed(0) : n.toFixed(2);
  const [whole, cents] = fixed.split(".");
  return `$${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}${cents ? `.${cents}` : ""}`;
}

module.exports = { round2, sum, formatUsd };
