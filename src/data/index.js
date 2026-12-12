"use strict";
const { CatalogError } = require("../errors");
const { indexBy, deepFreeze } = require("../utils/collections");
const { validateCatalog } = require("./validate");

/* Builds an immutable, validated catalog. Pass `overrides` (tests, randomized catalogs) to swap any table. */
function buildCatalog(overrides = {}) {
  const tables = {
    products: overrides.products || require("./products"),
    partners: overrides.partners || require("./partners"),
    offers: overrides.offers || require("./offers"),
    rules: overrides.rules || require("./rules"),
    sources: overrides.sources || require("./sources")
  };
  const problems = validateCatalog(tables);
  if (problems.length) throw new CatalogError(problems);
  const catalog = {
    ...tables,
    productById: indexBy(tables.products, "id"),
    partnerById: indexBy(tables.partners, "id"),
    offerById: indexBy(tables.offers, "id"),
    sourceById: indexBy(tables.sources, "id")
  };
  return deepFreeze(JSON.parse(JSON.stringify(catalog)));
}

let cached;
function defaultCatalog() { return (cached ||= buildCatalog()); }

module.exports = { buildCatalog, defaultCatalog };
