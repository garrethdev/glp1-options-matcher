"use strict";
/* Docs tests: docs/DATA.md matches the data tables, and every doc follows house style outside code. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { render, OUT } = require("../../scripts/gen-docs");
const { copyProblems } = require("../../src/utils/copy");

const ROOT = path.join(__dirname, "..", "..");

test("docs/DATA.md is generated from the current data (run npm run docs)", () => {
  assert.equal(fs.readFileSync(OUT, "utf8"), render());
});

test("docs carry no ampersand or dash outside code", () => {
  const files = ["README.md", "SAMPLE_USERS.md", ...fs.readdirSync(path.join(ROOT, "docs")).map(f => path.join("docs", f))];
  for (const f of files) {
    const prose = fs.readFileSync(path.join(ROOT, f), "utf8").replace(/```[\s\S]*?```/g, "").replace(/`[^`]*`/g, "");
    assert.deepEqual(copyProblems(prose), [], f);
  }
});
