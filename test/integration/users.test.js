"use strict";
/* Runs the 30 sample users in fixtures/users.js and checks each against its hand-worked answer. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { runUsers } = require("../../bin/match");

test("all sample users get their hand-checked answer", async () => {
  const rows = await runUsers({ live: false });
  assert.ok(rows.length >= 30);
  const failed = rows.filter(r => r.fails.length).map(r => `${r.user.name}: ${r.fails.join(", ")}`);
  assert.deepEqual(failed, []);
});

test("the sample set covers every payer type and every result status", async () => {
  const rows = await runUsers({ live: false });
  const payers = new Set(rows.map(r => r.user.profile.payer));
  for (const p of ["none", "employer_sf", "employer_fi", "marketplace", "medicare", "medicaid", "tricare_prime", "tricare_tfl", "fehb"]) assert.ok(payers.has(p), p);
  const statuses = new Set(rows.map(r => r.result.status));
  for (const s of ["recommended", "no_match", "see_doctor", "unlikely_to_qualify", "under_age"]) assert.ok(statuses.has(s), s);
  const partners = new Set(rows.filter(r => r.result.recommendation).map(r => r.result.recommendation.partner.id));
  for (const p of ["noom-med", "shed", "yucca", "embody"]) assert.ok(partners.has(p), p);
});
