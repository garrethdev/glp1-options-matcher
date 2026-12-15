"use strict";
/* The whole app against a real Postgres with the real migrations, through the HTTP API.
   Run with `npm run test:app-db` (scripts/app-db-test.sh sets the three URLs below).
   The admin connection is only used to look at what is stored and to move clocks back. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");
const { buildService } = require("../../src");
const { silentLogger } = require("../../src/utils/logger");

const API_URL = process.env.TEST_DATABASE_URL, JOBS_URL = process.env.TEST_JOBS_DATABASE_URL, ADMIN_URL = process.env.TEST_ADMIN_DATABASE_URL;
if (!API_URL || !JOBS_URL || !ADMIN_URL) throw new Error("Run this through scripts/app-db-test.sh");

const KEY1 = crypto.randomBytes(32).toString("hex"), KEY2 = crypto.randomBytes(32).toString("base64");
const SECRET = crypto.randomBytes(32).toString("hex");
const POLICY = "test-v1";
const ANSWERS = { state: "Ohio", age: "40_49", heightFt: 5, heightIn: 5, weightLb: 182, prefer: "shot", compounded: true, coverage: "none", budget: "150_300", history: ["none"] };

const baseEnv = extra => ({
  PARTNER_MODE: "mock", ADMIN_TOKEN: "t0ken", DATABASE_URL: API_URL, JOBS_DATABASE_URL: JOBS_URL, DATABASE_SSL: "false",
  HEALTH_DATA_KEY: KEY1, HEALTH_DATA_KEY_ID: "k1", SESSION_SECRET: SECRET, RATE_LIMIT_PER_MINUTE: "0", SENSITIVE_PER_WINDOW: "1000", ...extra
});

async function boot(extraEnv = {}, opts = {}) {
  const svc = buildService({ env: baseEnv(extraEnv), overrides: { port: 0, publicBaseUrl: "" }, logger: silentLogger, ...opts });
  await new Promise(r => svc.server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${svc.server.address().port}`;
  const call = async (method, p, { body, token, headers = {} } = {}) => {
    const res = await fetch(base + p, { method, redirect: "manual",
      headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  return { svc, base, call, get: (p, o) => call("GET", p, o), post: (p, body, o = {}) => call("POST", p, { body: body === undefined ? {} : body, ...o }), del: (p, o) => call("DELETE", p, o) };
}

let app, admin;
test.before(async () => {
  admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();
  app = await boot();
});
test.after(async () => { await app.svc.close(); await admin.end(); });

const sql = async (text, args) => (await admin.query(text, args)).rows;
const lastCode = svc => /Your code is (\d{6})/.exec(svc.mailer.memoryOutbox.at(-1).text)[1];
async function session(a = app) { const r = await a.post("/v1/session"); assert.equal(r.status, 201); return r.body.token; }
async function consented(a = app) {
  const token = await session(a);
  assert.equal((await a.post("/v1/consent", { kind: "collect_health", policyVersion: POLICY }, { token })).status, 200);
  return token;
}
async function withEmail(email, a = app) {
  const token = await consented(a);
  const start = await a.post("/v1/email/start", { email }, { token });
  assert.equal(start.status, 202);
  const done = await a.post("/v1/email/verify", { challenge: start.body.challenge, code: lastCode(a.svc) }, { token });
  assert.equal(done.status, 200);
  return { token, verify: done.body };
}
const subjectOf = token => JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString()).sub;

test("health says the store is postgres and up", async () => {
  const h = await app.get("/v1/health");
  assert.deepEqual(h.body, { ok: true, store: "postgres", partnerMode: "mock", marketplace: "snapshot", database: "up" });
});

test("a session is needed, and a forged or cut token is refused", async () => {
  assert.equal((await app.get("/v1/me")).status, 401);
  const token = await session();
  assert.equal((await app.get("/v1/me", { token })).status, 200);
  const forged = token.slice(0, -3) + (token.endsWith("AAA") ? "BBB" : "AAA");
  const bad = await app.get("/v1/me", { token: forged });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.error.code, "session_expired");
  const [body, mac] = token.split(".");
  const swapped = Buffer.from(JSON.stringify({ sub: crypto.randomUUID(), exp: 9999999999 })).toString("base64url") + "." + mac;
  assert.equal((await app.get("/v1/me", { token: swapped })).status, 401);
  assert.ok(body);
});

test("consent gates saving, and what is saved is ciphertext at rest", async () => {
  const token = await session();
  const status = await app.get("/v1/consent", { token });
  assert.deepEqual(status.body, { policies: { collect_health: POLICY, share_health: POLICY, reminder_email: POLICY, marketing_email: POLICY }, active: [], hasEmail: false });

  const refused = await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.error.code, "consent_required");
  assert.equal((await sql("select count(*)::int as n from health.intakes where subject_id = $1", [subjectOf(token)]))[0].n, 0);

  assert.equal((await app.post("/v1/consent", { kind: "collect_health", policyVersion: "never-registered" }, { token })).status, 400);
  assert.equal((await app.post("/v1/consent", { kind: "sell_my_data", policyVersion: POLICY }, { token })).status, 400);
  const granted = await app.post("/v1/consent", { kind: "collect_health", policyVersion: POLICY, surface: "ios" }, { token });
  assert.equal(granted.body.active.length, 1);
  assert.equal(granted.body.active[0].policyVersion, POLICY);

  const saved = await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.status, "recommended");
  assert.equal(saved.body.options.length, 3);
  assert.match(saved.body.saved.recommendationId, /^[0-9a-f-]{36}$/);

  const [intake] = await sql("select answers_ciphertext as ct, key_id from health.intakes where subject_id = $1", [subjectOf(token)]);
  assert.equal(intake.key_id, "k1");
  assert.equal(intake.ct[0], 1);
  for (const plain of ["Ohio", "182", "weightLb", "40_49"]) assert.equal(intake.ct.includes(Buffer.from(plain)), false, `${plain} must not be readable at rest`);
  const [rec] = await sql("select offer, partner, engine_version, detail_ciphertext as ct from health.recommendations where subject_id = $1", [subjectOf(token)]);
  assert.equal(rec.offer, saved.body.recommendation.offer.id);
  assert.equal(rec.ct.includes(Buffer.from("yearCostUsd")), false);
  assert.match(rec.engine_version, /^\d+\.\d+\.\d+$/);

  const me = await app.get("/v1/me", { token });
  assert.deepEqual(me.body.saved.answers, ANSWERS);
  assert.deepEqual(me.body.handoffs, []);

  const bad = await app.post("/v1/me/match", { answers: { ...ANSWERS, doctor: "yes" } }, { token });
  assert.equal(bad.status, 400);
  assert.equal((await app.post("/v1/me/match", { state: "Ohio" }, { token })).status, 400);
});

test("every audit row of a request carries that request's id", async () => {
  const token = await consented();
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  const me = await app.get("/v1/me", { token });
  const requestId = me.headers.get("x-request-id");
  const rows = await sql("select action, actor from audit.events where request_id = $1", [requestId]);
  assert.ok(rows.some(r => r.action === "read"), "the read of her answers is on the audit trail under the request id");
  assert.ok(rows.every(r => r.actor === "matcher_api"));
});

test("handoff: session, consent to share, reminder rules, prescription ID encrypted and shown only to her", async () => {
  assert.equal((await app.post("/v1/handoffs", { offerId: "noom-foundayo" })).status, 401);
  const noConsent = await session();
  assert.equal((await app.post("/v1/handoffs", { offerId: "noom-foundayo" }, { token: noConsent })).body.error.code, "consent_required");

  const token = await consented();
  assert.equal((await app.post("/v1/handoffs", { offerId: "nope" }, { token })).status, 400);
  assert.equal((await app.post("/v1/handoffs", { offerId: "noom-foundayo", email: "a@example.com", remindConsent: true }, { token })).status, 400, "an email typed here is not taken");
  const noShare = await app.post("/v1/handoffs", { offerId: "noom-foundayo", shareAnswers: true }, { token });
  assert.equal(noShare.status, 403, "passing answers on needs consent to share with that partner");
  assert.match(noShare.body.error.details.needs, /share_health for noom-med/);
  const noEmail = await app.post("/v1/handoffs", { offerId: "noom-foundayo", remindConsent: true }, { token });
  assert.equal(noEmail.status, 403, "a reminder needs reminder consent");

  const plain = await app.post("/v1/handoffs", { offerId: "noom-foundayo" }, { token });
  assert.equal(plain.status, 201);
  assert.equal(plain.body.answersShared, false);
  const go = await app.get(`/go/${plain.body.id}?state=AZ&goal=weight&drug=foundayo&ssn=1`);
  assert.equal(go.status, 302);
  const sent = new URL(go.headers.get("location"), app.base).searchParams;
  assert.equal(sent.get("state"), "AZ");
  assert.equal(sent.get("goal"), null, "health answers do not ride along without consent to share");
  assert.equal(sent.get("drug"), null);
  assert.equal(sent.get("ssn"), null);

  assert.equal((await app.post("/v1/consent", { kind: "share_health", policyVersion: POLICY, recipient: "shed" }, { token })).status, 200);
  assert.equal((await app.post("/v1/handoffs", { offerId: "noom-foundayo", shareAnswers: true }, { token })).status, 403, "consent for one partner does not cover another");
  assert.equal((await app.post("/v1/consent", { kind: "share_health", policyVersion: POLICY, recipient: "not-a-partner" }, { token })).status, 400);
  assert.equal((await app.post("/v1/consent", { kind: "share_health", policyVersion: POLICY, recipient: "noom-med" }, { token })).status, 200);
  const shared = await app.post("/v1/handoffs", { offerId: "noom-foundayo", shareAnswers: true }, { token });
  assert.equal(shared.status, 201);
  assert.equal(shared.body.answersShared, true);
  const go2 = new URL((await app.get(`/go/${shared.body.id}?state=AZ&goal=weight&drug=foundayo`)).headers.get("location"), app.base).searchParams;
  assert.equal(go2.get("goal"), "weight");
  assert.equal(go2.get("drug"), "foundayo");

  // The return link works on any device with only the id. The ID she pastes is encrypted at rest.
  assert.equal((await app.post(`/v1/handoffs/${plain.body.id}/prescription`, { rxId: "no" })).status, 400);
  const done = await app.post(`/v1/handoffs/${plain.body.id}/prescription`, { rxId: "rx-12345" });
  assert.equal(done.status, 200);
  assert.equal(done.body.status, "completed");
  assert.equal(done.body.rxId, "RX-12345");
  const [row] = await sql("select rx_id_ciphertext as ct, rx_key_id from health.handoffs where id = $1", [plain.body.id]);
  assert.equal(row.ct[0], 1);
  assert.equal(row.ct.includes(Buffer.from("RX-12345")), false);
  const anon = await app.get(`/v1/handoffs/${plain.body.id}`);
  assert.equal(anon.body.rxId, null, "the id alone does not show the prescription ID");
  assert.equal(anon.body.hasPrescription, true);
  assert.equal((await app.get(`/v1/handoffs/${plain.body.id}`, { token })).body.rxId, "RX-12345");
  assert.equal((await app.get(`/v1/handoffs/${plain.body.id}`, { token: await consented() })).body.rxId, null, "another person does not see it either");
  assert.equal((await app.get("/v1/handoffs/h_NOPE00000000")).status, 404);
  const mine = await app.get("/v1/me", { token });
  assert.deepEqual(mine.body.handoffs.map(h => h.id).sort(), [plain.body.id, shared.body.id].sort());
  assert.equal(mine.body.handoffs.find(h => h.id === plain.body.id).rxId, "RX-12345");
});

test("email: a code proves the address, wrong codes run out, and a second device picks up the same answers", async () => {
  const email = `pat.${crypto.randomBytes(4).toString("hex")}@example.com`;
  const token = await consented();
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  assert.equal((await app.post("/v1/email/start", { email: "not an email" }, { token })).status, 400);
  const start = await app.post("/v1/email/start", { email: `  ${email.toUpperCase()} ` }, { token });
  assert.equal(start.status, 202);
  assert.deepEqual(Object.keys(start.body).sort(), ["challenge", "expiresAt"], "the code is never in the response");
  const code = lastCode(app.svc);
  assert.equal(app.svc.mailer.memoryOutbox.at(-1).to, email);

  const other = await consented();
  assert.equal((await app.post("/v1/email/verify", { challenge: start.body.challenge, code }, { token: other })).status, 400, "a challenge belongs to the session that asked for it");
  const wrong = code === "000000" ? "000001" : "000000";
  assert.equal((await app.post("/v1/email/verify", { challenge: start.body.challenge, code: wrong }, { token })).status, 400);
  const ok = await app.post("/v1/email/verify", { challenge: start.body.challenge, code }, { token });
  assert.deepEqual(ok.body, { status: "attached", session: null });
  assert.equal((await app.post("/v1/email/verify", { challenge: start.body.challenge, code }, { token })).status, 429, "a code works once");
  assert.equal((await app.get("/v1/consent", { token })).body.hasEmail, true);
  assert.equal((await sql("select count(*)::int as n from ident.persons where email = $1", [email]))[0].n, 1);

  // Five wrong codes lock the challenge, even for the right code afterwards.
  const again = await app.post("/v1/email/start", { email }, { token: other });
  const real = lastCode(app.svc);
  for (let i = 0; i < 5; i++) assert.equal((await app.post("/v1/email/verify", { challenge: again.body.challenge, code: real === "111111" ? "222222" : "111111" }, { token: other })).status, 400);
  assert.equal((await app.post("/v1/email/verify", { challenge: again.body.challenge, code: real }, { token: other })).status, 429);

  // A new device: new session, same email, right code. She gets a session for her own answers.
  const device = await session();
  const s2 = await app.post("/v1/email/start", { email }, { token: device });
  const resumed = await app.post("/v1/email/verify", { challenge: s2.body.challenge, code: lastCode(app.svc) }, { token: device });
  assert.equal(resumed.body.status, "resumed");
  assert.equal(subjectOf(resumed.body.session.token), subjectOf(token));
  assert.deepEqual((await app.get("/v1/me", { token: resumed.body.session.token })).body.saved.answers, ANSWERS);
});

test("an expired code is refused", async () => {
  let now = new Date();
  const timed = await boot({}, { clock: () => now });
  try {
    const token = await consented(timed);
    const start = await timed.post("/v1/email/start", { email: "late@example.com" }, { token });
    const code = lastCode(timed.svc);
    now = new Date(now.getTime() + 16 * 60 * 1000);
    assert.equal((await timed.post("/v1/email/verify", { challenge: start.body.challenge, code }, { token })).status, 400);
  } finally { await timed.svc.close(); }
});

test("reminders: only with consent and a verified email, only once, and never marked sent when the mail went nowhere", async () => {
  const email = `remind.${crypto.randomBytes(4).toString("hex")}@example.com`;
  const { token } = await withEmail(email);
  await app.post("/v1/consent", { kind: "reminder_email", policyVersion: POLICY }, { token });
  const h = await app.post("/v1/handoffs", { offerId: "shed-comp-sema", remindConsent: true }, { token });
  assert.equal(h.status, 201);
  assert.equal(h.body.reminder, true);
  assert.deepEqual(await app.svc.jobs.runReminders(), [], "nothing is due before the wait has passed");
  await sql("update health.handoffs set created_at = now() - interval '25 hours' where id = $1", [h.body.id]);

  // This server has no webhook and no outbox file: the mail has nowhere durable to go.
  assert.deepEqual(await app.svc.jobs.runReminders(), []);
  assert.equal((await sql("select reminded_at from health.handoffs where id = $1", [h.body.id]))[0].reminded_at, null, "still due, so nothing is lost");

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "matcher-outbox-"));
  const withOutbox = await boot({ DATA_DIR: dir });
  try {
    const run = await withOutbox.post("/v1/reminders/run", {}, { headers: { "x-admin-token": "t0ken" } });
    assert.deepEqual(run.body.sent, [h.body.id]);
    const line = JSON.parse(fs.readFileSync(path.join(dir, "outbox.jsonl"), "utf8").trim().split("\n").at(-1));
    assert.equal(line.to, email);
    assert.match(line.text, new RegExp(`\\?return=${h.body.id}`));
    assert.match(line.subject, /Shed/);
    assert.deepEqual((await withOutbox.post("/v1/reminders/run", {}, { headers: { "x-admin-token": "t0ken" } })).body.sent, [], "one reminder per handoff");
    assert.equal((await withOutbox.post("/v1/reminders/run", {}, { headers: { "x-admin-token": "wrong" } })).status, 404);
    const [row] = await sql("select reminded_via from health.handoffs where id = $1", [h.body.id]);
    assert.equal(row.reminded_via, "outbox");
  } finally { await withOutbox.svc.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("export hands back everything in the clear and leaves a closed access request", async () => {
  const email = `export.${crypto.randomBytes(4).toString("hex")}@example.com`;
  const { token } = await withEmail(email);
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  const h = await app.post("/v1/handoffs", { offerId: "embody-comp-sema" }, { token });
  await app.post(`/v1/handoffs/${h.body.id}/prescription`, { rxId: "RX-777777" });
  const out = await app.get("/v1/me/export", { token });
  assert.equal(out.status, 200);
  assert.equal(out.body.email, email);
  assert.deepEqual(out.body.answers[0].answers, ANSWERS);
  assert.equal(out.body.results[0].detail.options.length, 3);
  assert.equal(out.body.handoffs[0].prescriptionId, "RX-777777");
  assert.deepEqual(out.body.consent.map(c => `${c.kind}:${c.action}`), ["collect_health:granted"]);
  assert.equal(JSON.stringify(out.body).includes("ciphertext"), false);
  const [req] = await sql("select kind, status, handled_by from ops.privacy_requests where subject_id = $1", [subjectOf(token)]);
  assert.deepEqual(req, { kind: "access", status: "done", handled_by: "self_service" });
});

test("taking back consent to collect deletes the answers, results and handoffs", async () => {
  const token = await consented();
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  await app.post("/v1/handoffs", { offerId: "embody-comp-sema" }, { token });
  const out = await app.post("/v1/consent/withdraw", { kind: "collect_health" }, { token });
  assert.deepEqual(out.body.deleted, { answers: 1, results: 1, handoffs: 1 });
  assert.deepEqual(out.body.consent.active, []);
  const me = await app.get("/v1/me", { token });
  assert.equal(me.body.saved, null);
  assert.deepEqual(me.body.handoffs, []);
  assert.equal((await app.post("/v1/me/match", { answers: ANSWERS }, { token })).status, 403);
});

test("delete my data removes everything that leads back to her and keeps the trails", async () => {
  const email = `erase.${crypto.randomBytes(4).toString("hex")}@example.com`;
  const { token } = await withEmail(email);
  const subject = subjectOf(token);
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  await app.post("/v1/handoffs", { offerId: "embody-comp-sema" }, { token });
  const out = await app.del("/v1/me", { token });
  assert.deepEqual(out.body, { erased: true, deleted: { answers: 1, results: 1, handoffs: 1, email: true } });
  const [left] = await sql(`select
    (select count(*) from health.subjects where id = $1)::int as subjects,
    (select count(*) from health.intakes where subject_id = $1)::int as intakes,
    (select count(*) from health.handoffs where subject_id = $1)::int as handoffs,
    (select count(*) from ident.persons where email = $2)::int as persons,
    (select count(*) from consent.events where subject_id = $1)::int as consent_events,
    (select count(*) from ops.privacy_requests where subject_id = $1 and kind = 'delete' and status = 'done')::int as requests`, [subject, email]);
  assert.deepEqual(left, { subjects: 0, intakes: 0, handoffs: 0, persons: 0, consent_events: 2, requests: 1 });
  assert.equal((await app.get("/v1/me", { token })).status, 404, "the old session leads nowhere");
  assert.equal((await app.get("/v1/me/export", { token })).status, 404);
});

test("the purge job runs as the jobs role and reports what it deleted", async () => {
  const token = await consented();
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  await sql("update health.intakes set created_at = now() - interval '100 days', expires_at = now() - interval '10 days' where subject_id = $1", [subjectOf(token)]);
  const counts = await app.svc.jobs.purge();
  assert.ok(counts.intakes >= 1);
  assert.equal((await app.get("/v1/me", { token })).body.saved, null);
});

test("key rotation: a new key writes, the old key still reads, and a wrong key reads nothing", async () => {
  const token = await consented();
  await app.post("/v1/me/match", { answers: ANSWERS }, { token });
  const rotated = await boot({ HEALTH_DATA_KEY: KEY2, HEALTH_DATA_KEY_ID: "k2", HEALTH_DATA_OLD_KEYS: `k1:${KEY1}` });
  const lost = await boot({ HEALTH_DATA_KEY: KEY2, HEALTH_DATA_KEY_ID: "k1" });
  try {
    assert.deepEqual((await rotated.get("/v1/me", { token })).body.saved.answers, ANSWERS, "rows written with the old key still open");
    await rotated.post("/v1/me/match", { answers: { ...ANSWERS, weightLb: 190 } }, { token });
    assert.equal((await sql("select key_id from health.intakes where subject_id = $1", [subjectOf(token)]))[0].key_id, "k2");
    assert.equal((await rotated.get("/v1/me", { token })).body.saved.answers.weightLb, 190);
    const blind = await lost.get("/v1/me", { token });
    assert.equal(blind.status, 500);
    assert.equal(blind.body.error.code, "decrypt_failed");
    assert.equal(JSON.stringify(blind.body).includes("190"), false);
  } finally { await rotated.svc.close(); await lost.svc.close(); }
});

test("when the database is down the match still answers and the rest says try again", async () => {
  const down = await boot({ DATABASE_URL: "postgres://matcher_api@127.0.0.1:9/none", JOBS_DATABASE_URL: "" });
  try {
    const match = await down.post("/v1/checkin/match", ANSWERS);
    assert.equal(match.status, 200);
    assert.equal(match.body.status, "recommended");
    const s = await down.post("/v1/session");
    assert.equal(s.status, 503);
    assert.equal(s.body.error.code, "store_unavailable");
    assert.equal(JSON.stringify(s.body).includes("ECONNREFUSED"), false, "no connection detail leaks");
    assert.equal((await down.get("/v1/health")).body.database, "down");
    // A session from before the outage still gets her result, just not saved.
    const token = await consented();
    const kept = await down.post("/v1/me/match", { answers: ANSWERS }, { token });
    assert.equal(kept.status, 200);
    assert.equal(kept.body.status, "recommended");
    assert.equal(kept.body.saved, null);
    assert.equal(kept.body.notSaved, "store_unavailable");
  } finally { await down.svc.close(); }
});

test("the app role can do nothing but call the api, even with the app's own connection", async () => {
  const c = new Client({ connectionString: API_URL });
  await c.connect();
  try {
    await assert.rejects(c.query("select * from health.intakes"), /permission denied/);
    await assert.rejects(c.query("select * from ident.persons"), /permission denied/);
    await assert.rejects(c.query("select jobs.purge_expired()"), /permission denied/);
  } finally { await c.end(); }
});

test("the server refuses to start with a database and no secrets", () => {
  assert.throws(() => buildService({ env: { DATABASE_URL: API_URL }, logger: silentLogger }), /HEALTH_DATA_KEY, HEALTH_DATA_KEY_ID, SESSION_SECRET/);
  assert.throws(() => buildService({ env: baseEnv({ SESSION_SECRET: "short" }), logger: silentLogger }), /at least 32 characters/);
  assert.throws(() => buildService({ env: baseEnv({ HEALTH_DATA_KEY: "abcd" }), logger: silentLogger }), /32 bytes/);
});
