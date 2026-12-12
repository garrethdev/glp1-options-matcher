"use strict";
/* Marketplace coverage recorded from the CMS Marketplace API (drugs/covered) on 2026-12-11, one county
   per state, summarized per insurer. Used when no live API key is set or the live call fails.
   coverage: product -> "all" (every plan of that insurer covers it) | "none" (no plan does).
   A county row with issuer "*" means every insurer in the county. Products not listed were mixed or not
   provided, so no rule is produced and the engine says "unknown". */

const NONE_WEIGHT = { foundayo: "none", "wegovy-pen": "none", "wegovy-pill": "none", zepbound: "none" };
const ALL_WEIGHT = { foundayo: "all", "wegovy-pen": "all", "wegovy-pill": "all", zepbound: "all" };

const COUNTIES = [
  { zip: "77002", state: "TX", county: "Harris", fips: "48201" },
  { zip: "33130", state: "FL", county: "Miami-Dade", fips: "12086" },
  { zip: "43215", state: "OH", county: "Franklin", fips: "39049" },
  { zip: "85004", state: "AZ", county: "Maricopa", fips: "04013" },
  { zip: "27601", state: "NC", county: "Wake", fips: "37183" },
  { zip: "25301", state: "WV", county: "Kanawha", fips: "54039" },
  { zip: "19901", state: "DE", county: "Kent", fips: "10001" },
  { zip: "58102", state: "ND", county: "Cass", fips: "38017" }
];

const ENTRIES = [
  ...["Harris", "Miami-Dade", "Franklin", "Maricopa", "Wake", "Kanawha", "Kent"].flatMap(county =>
    [2026, 2027].map(year => ({ county, year, issuer: "*", coverage: NONE_WEIGHT }))),
  { county: "Miami-Dade", year: 2026, issuer: "UnitedHealthcare", coverage: { mounjaro: "all", "ozempic-pen": "all", "ozempic-pill": "all" } },
  { county: "Miami-Dade", year: 2027, issuer: "UnitedHealthcare", coverage: { mounjaro: "all", "ozempic-pen": "all", "ozempic-pill": "all" } },
  { county: "Cass", year: 2026, issuer: "Medica", coverage: { "wegovy-pen": "all", zepbound: "all", foundayo: "none", "wegovy-pill": "none" } },
  { county: "Cass", year: 2027, issuer: "Medica", coverage: { "wegovy-pen": "all", zepbound: "all", foundayo: "none", "wegovy-pill": "none" } },
  { county: "Cass", year: 2027, issuer: "Sanford Health Plan", coverage: { zepbound: "all", foundayo: "none", "wegovy-pen": "none", "wegovy-pill": "none" } },
  { county: "Cass", year: 2026, issuer: "Blue Cross Blue Shield of North Dakota", coverage: ALL_WEIGHT },
  { county: "Cass", year: 2027, issuer: "Blue Cross Blue Shield of North Dakota", coverage: NONE_WEIGHT }
];

module.exports = { COUNTIES, ENTRIES, recordedOn: "2026-12-11" };
