"use strict";
/* Handoff tests: create, open, prescription ID, prefill whitelist, no health data stored, email kept
   only with consent, reminder timing, mailer and store fallbacks. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { defaultCatalog } = require("../../src/data");
const { parseProfile } = require("../../src/profile/schema");
const { buildAnswers, prefillParams, heightText } = require("../../src/handoff/answers");
const { partnerUrl, MOCK_PREFILL } = require("../../src/handoff/links");
const { normalizeRxId } = require("../../src/handoff/rx");
const { createMemoryStore, createFileStore } = require("../../src/handoff/store");
const { createMailer } = require("../../src/handoff/mailer");
const { createHandoffService } = require("../../src/handoff/service");
const { runReminders } = require("../../src/handoff/reminders");
const { ValidationError, NotFoundError } = require("../../src/errors");

const catalog = defaultCatalog();
const noom = catalog.partnerById["noom-med"];
const profile = parseProfile({ state: "FL", zip: "33130", payer: "none", goal: "weight", heightIn: 66, weightLb: 200 });
const rec = { drug: { productId: "foundayo", brand: "Foundayo" } };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "glp1-"));

test("answers to copy come from the profile and the pick", () => {
  const a = buildAnswers(profile, rec);
  assert.deepEqual(a.map(x => x.label), ["State", "ZIP code", "Insurance", "Goal", "Height", "Weight", "Medication to ask about"]);
  assert.equal(a.find(x => x.label === "Height").value, "5 ft 6 in");
  assert.equal(heightText(71), "5 ft 11 in");
});

test("prefill sends only parameters the partner config allows, never height or weight", () => {
  assert.deepEqual(prefillParams(noom.prefill, profile, rec), {}, "real partners have no confirmed prefill");
  const q = prefillParams(MOCK_PREFILL, profile, rec);
  assert.deepEqual(q, { state: "FL", goal: "weight", drug: "foundayo" });
  const sneaky = prefillParams({ supported: true, params: { heightIn: "h", weightLb: "w", state: "st" } }, profile, rec);
  assert.deepEqual(sneaky, { st: "FL" });
});

test("partner links: mock page in mock mode, placeholder affiliate link in live mode", () => {
  const mock = partnerUrl(noom, { mode: "mock", baseUrl: "http://x", handoffId: "h_1", params: { state: "FL", weight: "200" } });
  assert.equal(mock, "http://x/mock-partner.html?state=FL&partner=noom-med&ref=h_1");
  const live = partnerUrl(noom, { mode: "live", params: { state: "FL" } });
  assert.equal(live, "https://partners.example/noom-med?aff=PLACEHOLDER", "no prefill until the partner confirms it");
});

test("prescription IDs are shape checked and normalized", () => {
  assert.equal(normalizeRxId("  rx-12ab3 ", noom), "RX-12AB3");
  for (const bad of ["", "ab", "has space", "x".repeat(41), 12345, null, "<script>"]) assert.throws(() => normalizeRxId(bad, noom), ValidationError, String(bad));
});

test("handoff lifecycle: create, open, add prescription", async () => {
  const store = createMemoryStore();
  let t = Date.parse("2026-12-12T10:00:00Z");
  const svc = createHandoffService({ store, catalog, mode: "mock", baseUrl: "", clock: () => new Date(t) });
  const h = await svc.create({ offerId: "noom-foundayo", email: "pat@example.com", remindConsent: true });
  assert.equal(h.status, "started");
  assert.equal(h.goUrl, `/go/${h.id}`);
  assert.equal(h.reminder, true);
  const url = await svc.open(h.id, { state: "FL", goal: "weight", heightIn: "66" });
  assert.equal(url, `/mock-partner.html?state=FL&goal=weight&partner=noom-med&ref=${h.id}`);
  assert.equal((await store.get(h.id)).status, "opened");
  t += 3600e3;
  await assert.rejects(svc.addPrescription(h.id, "x"), ValidationError);
  const done = await svc.addPrescription(h.id, "RX-12345");
  assert.equal(done.status, "completed");
  assert.equal(done.rxId, "RX-12345");
  const stored = await store.get(h.id);
  assert.equal(Object.keys(stored).some(k => /height|weight|state|goal|payer/i.test(k)), false, "no health data stored");
});

test("handoff input is validated", async () => {
  const svc = createHandoffService({ store: createMemoryStore(), catalog });
  await assert.rejects(svc.create({ offerId: "direct-foundayo" }), ValidationError);
  await assert.rejects(svc.create({ offerId: "nope" }), ValidationError);
  await assert.rejects(svc.create({ offerId: "noom-foundayo", email: "not-an-email", remindConsent: true }), ValidationError);
  await assert.rejects(svc.get("h_missing"), NotFoundError);
  const h = await svc.create({ offerId: "noom-foundayo", email: "pat@example.com" });
  assert.equal(h.reminder, false, "no consent, no reminder, email not kept");
  assert.equal((await svc.get(h.id)).reminder, false);
  assert.equal((await svc.get(h.id)).id, h.id);
  const store2 = createMemoryStore();
  const h2 = await createHandoffService({ store: store2, catalog }).create({ offerId: "noom-foundayo", email: "pat@example.com" });
  assert.equal((await store2.get(h2.id)).email, null, "email is not kept without reminder consent");
});

test("reminders: one per handoff, only with consent, only after the wait, never after an ID", async () => {
  const store = createMemoryStore();
  const mailer = createMailer({});
  let now = new Date("2026-12-12T10:00:00Z");
  const svc = createHandoffService({ store, catalog, clock: () => now });
  const a = await svc.create({ offerId: "noom-foundayo", email: "a@example.com", remindConsent: true });
  const b = await svc.create({ offerId: "shed-comp-sema", email: "b@example.com", remindConsent: true });
  await svc.create({ offerId: "shed-comp-sema" });
  await svc.addPrescription(b.id, "RX-99999");
  const run = at => runReminders({ store, mailer, catalog, now: new Date(at), afterHours: 24, baseUrl: "https://app.test" });
  assert.deepEqual(await run("2026-12-13T09:00:00Z"), [], "too early");
  assert.deepEqual(await run("2026-12-13T11:00:00Z"), [a.id]);
  assert.deepEqual(await run("2026-12-14T11:00:00Z"), [], "only once");
  assert.equal(mailer.memoryOutbox.length, 1);
  assert.equal(mailer.memoryOutbox[0].to, "a@example.com");
  assert.match(mailer.memoryOutbox[0].text, new RegExp(`https://app.test/\\?return=${a.id}`));
});

test("mailer falls back: webhook, then outbox file, then memory", async () => {
  const dir = tmp();
  const failing = async () => { throw new Error("down"); };
  const ok = async () => ({ ok: true, status: 200, json: async () => ({}) });
  assert.equal((await createMailer({ webhookUrl: "https://hook.test", fetchImpl: ok }).send({ to: "x" })).via, "webhook");
  assert.equal((await createMailer({ webhookUrl: "https://hook.test", fetchImpl: failing, dataDir: dir }).send({ to: "x" })).via, "outbox");
  assert.equal(fs.readFileSync(path.join(dir, "outbox.jsonl"), "utf8").trim().split("\n").length, 1);
  const m = createMailer({ webhookUrl: "https://hook.test", fetchImpl: failing });
  assert.equal((await m.send({ to: "x" })).via, "memory");
});

test("file store persists and survives a failed write by staying in memory", async () => {
  const dir = tmp();
  const s1 = createFileStore(dir);
  await s1.put({ id: "h_1", status: "started" });
  const s2 = createFileStore(dir);
  assert.equal((await s2.get("h_1")).status, "started");
  fs.rmSync(dir, { recursive: true, force: true });
  fs.writeFileSync(dir, "now a file, so writes under it fail");
  await s2.put({ id: "h_2", status: "started" });
  assert.equal((await s2.get("h_2")).status, "started");
  assert.match(s2.kind, /memory/);
  fs.rmSync(dir, { force: true });
});
