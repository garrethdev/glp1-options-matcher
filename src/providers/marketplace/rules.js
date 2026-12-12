"use strict";
/* Turns a per-product coverage tally into rule rows the engine understands. Shared by the live client
   and the recorded snapshot, so both produce identical shapes. */

function yearBounds(year) { return { from: `${year}-01-01`, to: `${year}-12-31` }; }

/* tally: { productId: "all" | "none" }. issuer "*" = every insurer in the county. */
function coverageRules({ state, county, issuer, year, tally, source, verified }) {
  const all = Object.keys(tally).filter(p => tally[p] === "all").sort();
  const none = Object.keys(tally).filter(p => tally[p] === "none").sort();
  const where = `${county}, ${state}, plan year ${year}`;
  const scope = { payer: "marketplace", state, county, ...(issuer === "*" ? {} : { issuer }) };
  const label = issuer === "*" ? "every marketplace plan" : `${issuer} marketplace plans`;
  const idBase = `MKT-${state}-${county}-${issuer === "*" ? "ALL" : issuer}-${year}`.replace(/[^A-Za-z0-9-]+/g, "_");
  const rows = [];
  if (all.length) rows.push({ id: `${idBase}-allow`, scope: { ...scope, product: all }, effect: "allow", channel: "plan", copayUsd: null, ...yearBounds(year),
    text: `Covered on ${label} in ${where}.`, source, verified });
  if (none.length) rows.push({ id: `${idBase}-block`, scope: { ...scope, product: none }, effect: "block", ...yearBounds(year),
    text: `Not covered on ${label} in ${where}.`, source, verified });
  return rows;
}

module.exports = { coverageRules };
