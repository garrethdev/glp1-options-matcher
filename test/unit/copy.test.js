"use strict";
/* House style test: no ampersands, em dashes or en dashes in anything a user reads (engine messages,
   data text, web pages, docs). */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { copyProblems } = require("../../src/utils/copy");
const { MESSAGES } = require("../../src/engine/messages");
const { defaultCatalog } = require("../../src/data");
const { reminderEmail } = require("../../src/handoff/reminders");

const ROOT = path.join(__dirname, "..", "..");

function strings(obj) {
  const out = [];
  for (const v of Object.values(obj)) {
    if (typeof v === "string") out.push(v);
    else if (typeof v === "function") out.push(String(v(...Array(v.length).fill("X"))));
    else if (v && typeof v === "object") out.push(...strings(v));
  }
  return out;
}

test("engine messages follow house style (no ampersands, no em dashes)", () => {
  for (const s of strings(MESSAGES)) assert.deepEqual(copyProblems(s), [], s);
});

test("partner checklists and rule texts follow house style", () => {
  const c = defaultCatalog();
  for (const p of c.partners) for (const s of p.checklist) assert.deepEqual(copyProblems(s), [], s);
  for (const r of c.rules) { assert.deepEqual(copyProblems(r.text), [], r.id); if (r.hint) assert.deepEqual(copyProblems(r.hint), [], r.id); }
});

test("reminder email follows house style", () => {
  const m = reminderEmail({ to: "a@b.co", partnerName: "Noom Med", returnUrl: "https://x.test/?return=h_1" });
  assert.deepEqual(copyProblems(m.subject + m.text), []);
});

test("web pages and scripts carry no ampersand or dash in visible text", () => {
  for (const f of ["index.html", "mock-partner.html"]) {
    const html = fs.readFileSync(path.join(ROOT, "web", f), "utf8").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, " ");
    assert.deepEqual(copyProblems(html), [], f);
  }
  for (const f of ["app.js", "mock-partner.js"]) {
    const js = fs.readFileSync(path.join(ROOT, "web", f), "utf8");
    const literals = js.match(/"(?:[^"\\]|\\.)*"/g) || [];
    for (const l of literals) assert.deepEqual(copyProblems(l), [], `${f}: ${l}`);
  }
});
