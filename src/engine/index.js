"use strict";
/* One import for the whole engine: recommend, coverage, offers, partners, pricing, rule scope and cheaper options. */
module.exports = {
  ...require("./recommend"),
  ...require("./coverage"),
  ...require("./offers"),
  ...require("./partners"),
  ...require("./pricing"),
  ...require("./scope"),
  ...require("./cheaper")
};
