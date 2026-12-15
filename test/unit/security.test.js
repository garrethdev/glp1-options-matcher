"use strict";
/* The pieces that guard stored data, tested with no database: field encryption, signed tokens,
   rate limits, database error mapping, and the two services against an in-memory stand in. */
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const { createEnvelope, parseKey, parseOldKeys } = require("../../src/security/envelope");
const { createSigner } = require("../../src/security/tokens");
const { createRateLimiter } = require("../../src/security/ratelimit");
const { mapDbError, createDb } = require("../../src/db/client");
const { createDbHandoffService } = require("../../src/handoff/dbService");
const { createHealthService, codeEmail } = require("../../src/health/service");
const { createDbJobs } = require("../../src/jobs/dbJobs");
const { defaultCatalog } = require("../../src/data");
const { loadConfig } = require("../../src/config");
const { AppError } = require("../../src/errors");
const { copyProblems } = require("../../src/utils/copy");

const A = "0b0e4f0e-1111-4222-8333-444455556666", B = "9c9d8e7f-aaaa-4bbb-8ccc-ddddeeeeffff";
const catalog = defaultCatalog();

test("envelope: the stored shape, round trip, and everything that must fail", () => {
  const key = crypto.randomBytes(32);
  const env = createEnvelope({ keyId: "k1", key });
  const value = { answers: { state: "Ohio", weightLb: 182 } };
  const { ciphertext, keyId } = env.seal(value, A);
  assert.equal(keyId, "k1");
  assert.equal(ciphertext[0], 1, "version byte");
  assert.equal(ciphertext.length, 1 + 12 + Buffer.byteLength(JSON.stringify(value)) + 16);
  assert.equal(ciphertext.includes(Buffer.from("Ohio")), false);
  assert.deepEqual(env.open(ciphertext, "k1", A), value);
  assert.deepEqual(env.open(ciphertext.toString("base64"), "k1", A.toUpperCase()), value, "base64 input and id case do not matter");
  assert.notDeepEqual(env.seal(value, A).ciphertext, ciphertext, "a fresh nonce every time");

  const fails = fn => assert.throws(fn, e => e instanceof AppError && e.code === "decrypt_failed" && !/Ohio|key|tag/i.test(e.message));
  fails(() => env.open(ciphertext, "k1", B)); // a row copied to another subject
  fails(() => env.open(ciphertext, "k9", A)); // unknown key id
  const flipped = Buffer.from(ciphertext); flipped[20] ^= 1;
  fails(() => env.open(flipped, "k1", A));
  const wrongVersion = Buffer.from(ciphertext); wrongVersion[0] = 2;
  fails(() => env.open(wrongVersion, "k1", A));
  fails(() => env.open(ciphertext.subarray(0, 20), "k1", A));
  fails(() => createEnvelope({ keyId: "k1", key: crypto.randomBytes(32) }).open(ciphertext, "k1", A));
  assert.throws(() => env.seal(value, ""), /subject id/);

  // Rotation: the new key writes, old keys still read.
  const next = createEnvelope({ keyId: "k2", key: crypto.randomBytes(32), oldKeys: { k1: key } });
  assert.deepEqual(next.open(ciphertext, "k1", A), value);
  assert.equal(next.seal(value, A).keyId, "k2");
  assert.deepEqual(next.knownKeyIds(), ["k1", "k2"]);
});

test("envelope keys: hex or base64, exactly 32 bytes, ids in the shape the tables accept", () => {
  const raw = crypto.randomBytes(32);
  assert.deepEqual(parseKey(raw.toString("hex")), raw);
  assert.deepEqual(parseKey(` ${raw.toString("base64")} `), raw);
  assert.throws(() => parseKey("abcd", "HEALTH_DATA_KEY"), /HEALTH_DATA_KEY must be 32 bytes/);
  assert.throws(() => parseKey(""), /32 bytes/);
  assert.deepEqual(parseOldKeys(`k0:${raw.toString("hex")}, k00:${raw.toString("base64")}`), { k0: raw, k00: raw });
  assert.deepEqual(parseOldKeys(""), {});
  assert.throws(() => parseOldKeys(`K0:${raw.toString("hex")}`), /id:key/);
  assert.throws(() => createEnvelope({ keyId: "Bad Id", key: raw }), /HEALTH_DATA_KEY_ID/);
  assert.throws(() => createEnvelope({ keyId: "k1", key: Buffer.alloc(16) }), /32 bytes/);
});

test("tokens: signed, bound to a purpose, expiring, and the email code is tied to its challenge", () => {
  let now = new Date("2026-12-15T12:00:00Z");
  const signer = createSigner({ secret: "s".repeat(32), clock: () => now });
  const { token, expiresAt } = signer.sign("session", { sub: A }, 60);
  assert.equal(expiresAt, "2026-12-15T12:01:00.000Z");
  assert.equal(signer.verify("session", token).sub, A);
  assert.equal(signer.verify("email", token), null, "a session token is not an email challenge");
  assert.equal(createSigner({ secret: "t".repeat(32), clock: () => now }).verify("session", token), null, "another secret");
  const [body, mac] = token.split(".");
  const forgedBody = Buffer.from(JSON.stringify({ sub: B, exp: 9999999999 })).toString("base64url");
  assert.equal(signer.verify("session", `${forgedBody}.${mac}`), null);
  assert.equal(signer.verify("session", `${body}.${mac.slice(0, -2)}`), null);
  for (const junk of ["", "a", "a.b.c", ".", `${body}.`, null, 12, "x".repeat(3000)]) assert.equal(signer.verify("session", junk), null);
  now = new Date("2026-12-15T12:00:59Z");
  assert.ok(signer.verify("session", token));
  now = new Date("2026-12-15T12:01:00Z");
  assert.equal(signer.verify("session", token), null, "expired on the second");

  const c1 = signer.sign("email", { sub: A, email: "a@example.com", n: "1" }, 900).token;
  const c2 = signer.sign("email", { sub: A, email: "a@example.com", n: "2" }, 900).token;
  assert.match(signer.codeFor(c1), /^\d{6}$/);
  assert.equal(signer.codeFor(c1), signer.codeFor(c1));
  assert.notEqual(signer.codeFor(c1), signer.codeFor(c2), "a code from one challenge does not fit another");
  assert.equal(signer.sameCode(signer.codeFor(c1), signer.codeFor(c1)), true);
  assert.equal(signer.sameCode("123456", "12345"), false);
  assert.throws(() => createSigner({ secret: "short" }), /at least 32/);
});

test("rate limiter: counts per key inside a window, then lets go", () => {
  let now = 1000;
  const rl = createRateLimiter({ clock: () => now });
  const rule = { limit: 3, windowMs: 60000 };
  assert.deepEqual([1, 2, 3].map(() => rl.check("ip1", rule).ok), [true, true, true]);
  const blocked = rl.check("ip1", rule);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.retryAfterSec, 60);
  assert.equal(rl.check("ip2", rule).ok, true, "another caller is not affected");
  now += 59000;
  assert.equal(rl.check("ip1", rule).retryAfterSec, 1);
  now += 1000;
  assert.equal(rl.check("ip1", rule).ok, true, "a new window");
  assert.equal(rl.check("off", { limit: 0, windowMs: 1 }).ok, true, "0 switches a limit off");
  const small = createRateLimiter({ clock: () => now, maxKeys: 5 });
  for (let i = 0; i < 50; i++) small.check(`k${i}`, rule);
  assert.ok(small.size() <= 7, "memory stays bounded");
});

test("database errors: only our fixed words pass through, nothing else leaks", () => {
  const map = (message, code) => mapDbError(Object.assign(new Error(message), code ? { code } : {}));
  assert.deepEqual([map("not_found: handoff").status, map("not_found: handoff").code], [404, "not_found"]);
  assert.deepEqual([map("invalid: a reminder needs an email on file").status, map("invalid: x").code], [400, "invalid"]);
  const consent = map("consent_required: share_health for noom-med");
  assert.deepEqual([consent.status, consent.code, consent.details.needs], [403, "consent_required", "share_health for noom-med"]);
  assert.deepEqual([map("identity_in_use: this identity already belongs to a subject").status], [409]);
  assert.equal(map('duplicate key value violates unique constraint "handoffs_pkey"', "23505").status, 409);
  assert.equal(map('new row violates check constraint "handoffs_rx_envelope_v1"', "23514").status, 400);
  for (const e of [map("connect ECONNREFUSED 10.0.0.5:5432", "ECONNREFUSED"), map('permission denied for table intakes', "42501"), map("syntax error at or near select", "42601")]) {
    assert.deepEqual([e.status, e.code], [503, "store_unavailable"]);
    assert.doesNotMatch(e.message, /ECONNREFUSED|10\.0|intakes|select|permission/);
  }
  const mine = new AppError("x", { code: "y", status: 418 });
  assert.equal(mapDbError(mine), mine);
});

test("database client: only api and jobs functions can be named, arguments are always bound", async () => {
  const seen = [];
  const pgImpl = { Pool: class { on() {} async connect() { return { query: async (text, args) => { seen.push([text, args]); return { rows: [{ v: 1 }] }; }, release() {} }; } async end() {} } };
  const db = createDb({ connectionString: "postgres://x", pgImpl });
  assert.equal(await db.scalar("api.find_subject", ["a@example.com'; drop table x; --", null], { requestId: "req-1" }), 1);
  assert.deepEqual(seen.map(s => s[0]), ["begin", "select pg_catalog.set_config('matcher.request_id', $1, true)", "select * from api.find_subject($1, $2)", "commit"]);
  assert.deepEqual(seen[2][1], ["a@example.com'; drop table x; --", null]);
  for (const bad of ["health.intakes", "api.x; drop table y", "pg_catalog.now", "api.Find", "jobs."]) await assert.rejects(db.rows(bad, []), /not a store function/);
  await db.close();
});

/* A stand in for the database functions the two services call. */
function fakeDb(overrides = {}) {
  const calls = [];
  const handoffs = new Map();
  const fns = {
    "api.create_handoff": ([id, subject, offer, partner, rec, remind, shares]) => {
      const row = { id, subject_id: subject, offer, partner, status: "started", shares_health: shares, remind_consent: remind, rx_id_ciphertext: null, rx_key_id: null, created_at: new Date(), completed_at: null };
      handoffs.set(id, row); return [row];
    },
    "api.get_handoff": ([id]) => handoffs.has(id) ? [handoffs.get(id)] : [],
    "api.list_handoffs": ([subject]) => [...handoffs.values()].filter(h => h.subject_id === subject),
    "api.mark_handoff_opened": ([id]) => handoffs.has(id) ? [Object.assign(handoffs.get(id), { status: "opened" })] : [],
    "api.add_prescription": ([id, ct, keyId]) => [Object.assign(handoffs.get(id), { rx_id_ciphertext: ct, rx_key_id: keyId, status: "completed", completed_at: new Date() })],
    ...overrides
  };
  return {
    calls, handoffs,
    async rows(fn, args = []) { calls.push([fn, args]); if (!fns[fn]) throw new Error(`fake db has no ${fn}`); return fns[fn](args); },
    async scalar(fn, args) { const r = await this.rows(fn, args); return Array.isArray(r) ? (r.length ? Object.values(r[0])[0] : null) : r; }
  };
}

test("handoffs on the store: a session is needed, health answers ride along only with her say so, the prescription ID is hers alone", async () => {
  const db = fakeDb();
  const envelope = createEnvelope({ keyId: "k1", key: crypto.randomBytes(32) });
  const svc = createDbHandoffService({ db, envelope, catalog, mode: "mock", baseUrl: "https://x.test" });
  await assert.rejects(svc.create({ offerId: "noom-foundayo" }, {}), e => e.status === 401 && e.code === "session_required");
  await assert.rejects(svc.create({ offerId: "direct-lilly-zepbound" }, { subject: A }), /offerId/);
  await assert.rejects(svc.create({ offerId: "noom-foundayo", email: "a@example.com" }, { subject: A }), /verify the email first/);
  await assert.rejects(svc.create({ offerId: "noom-foundayo", shareAnswers: "yes" }, { subject: A }), /shareAnswers/);
  await assert.rejects(svc.create({ offerId: "noom-foundayo", recommendationId: "1 or 1=1" }, { subject: A }), /recommendationId/);

  const quiet = await svc.create({ offerId: "noom-foundayo" }, { subject: A });
  assert.match(quiet.id, /^h_[A-Z2-9]{16}$/);
  assert.equal(quiet.goUrl, `https://x.test/go/${quiet.id}`);
  assert.deepEqual(db.calls.at(-1)[1].slice(1), [A, "noom-foundayo", "noom-med", null, false, false]);
  const loud = await svc.create({ offerId: "noom-foundayo", shareAnswers: true, remindConsent: true }, { subject: A });
  assert.deepEqual(db.calls.at(-1)[1].slice(4), [null, true, true]);

  const params = { state: "AZ", goal: "weight", drug: "foundayo", email: "leak@example.com" };
  const q = new URL(await svc.open(quiet.id, params)).searchParams;
  assert.deepEqual([q.get("state"), q.get("goal"), q.get("drug"), q.get("email")], ["AZ", null, null, null]);
  const l = new URL(await svc.open(loud.id, params)).searchParams;
  assert.deepEqual([l.get("state"), l.get("goal"), l.get("drug"), l.get("email")], ["AZ", "weight", "foundayo", null]);
  await assert.rejects(svc.open("h_MISSING", {}), e => e.status === 404);

  // In live mode a partner with no prefill gets nothing, so nothing is ever marked as shared.
  const live = createDbHandoffService({ db, envelope, catalog, mode: "live", baseUrl: "" });
  await live.create({ offerId: "noom-foundayo", shareAnswers: true }, { subject: A });
  assert.equal(db.calls.at(-1)[1][6], catalog.partnerById["noom-med"].prefill.supported && ["goal", "drug"].some(k => catalog.partnerById["noom-med"].prefill.params[k]) ? true : false);

  await assert.rejects(svc.addPrescription(quiet.id, "no"), /does not look like/);
  const done = await svc.addPrescription(quiet.id, "rx-12345");
  assert.equal(done.rxId, "RX-12345");
  const stored = db.handoffs.get(quiet.id);
  assert.equal(stored.rx_id_ciphertext[0], 1);
  assert.equal(stored.rx_id_ciphertext.includes(Buffer.from("RX-12345")), false);
  assert.equal(envelope.open(stored.rx_id_ciphertext, "k1", A), "RX-12345");
  assert.deepEqual([(await svc.get(quiet.id, {})).rxId, (await svc.get(quiet.id, {})).hasPrescription], [null, true]);
  assert.equal((await svc.get(quiet.id, { subject: B })).rxId, null);
  assert.equal((await svc.get(quiet.id, { subject: A })).rxId, "RX-12345");
  assert.deepEqual((await svc.list({ subject: A })).map(h => h.rxId).filter(Boolean), ["RX-12345"]);
  await assert.rejects(svc.get("h_MISSING", {}), e => e.status === 404);
});

function healthWith(dbOverrides = {}, clock = () => new Date("2026-12-15T12:00:00Z")) {
  const outbox = [];
  const db = fakeDb({ "api.find_subject": () => [{ v: null }], "api.attach_identity": () => [{ v: "person" }], ...dbOverrides });
  const cfg = loadConfig({}, {});
  const signer = createSigner({ secret: "s".repeat(32), clock });
  const health = createHealthService({ db, envelope: createEnvelope({ keyId: "k1", key: crypto.randomBytes(32) }), signer, mailer: { send: async m => { outbox.push(m); return { via: "memory" }; } }, catalog, cfg, clock });
  return { health, db, outbox, signer, code: () => /Your code is (\d{6})/.exec(outbox.at(-1).text)[1] };
}

test("email codes: bound to the session, five wrong tries, one use, and the address is tidied", async () => {
  const t = healthWith();
  await assert.rejects(t.health.startEmail(A, { email: "nope" }), /valid email/);
  const start = await t.health.startEmail(A, { email: "  Pat@Example.COM " });
  assert.equal(t.outbox[0].to, "pat@example.com");
  assert.equal(JSON.stringify(start).includes(t.code()), false);
  const bad = code => assert.rejects(t.health.verifyEmail(A, { challenge: start.challenge, code }), e => e.code === "bad_code");
  await assert.rejects(t.health.verifyEmail(B, { challenge: start.challenge, code: t.code() }), e => e.code === "bad_code");
  await bad(undefined); await bad(123456);
  const wrong = t.code() === "000000" ? "000001" : "000000";
  for (let i = 0; i < 5; i++) await bad(wrong);
  await assert.rejects(t.health.verifyEmail(A, { challenge: start.challenge, code: t.code() }), e => e.code === "too_many_tries" && e.status === 429);
  assert.equal(t.db.calls.some(c => c[0] === "api.attach_identity"), false, "nothing is attached after a lockout");

  const again = await t.health.startEmail(A, { email: "pat@example.com" });
  assert.deepEqual(await t.health.verifyEmail(A, { challenge: again.challenge, code: ` ${t.code()} ` }), { status: "attached", session: null });
  assert.deepEqual(t.db.calls.at(-1), ["api.attach_identity", [A, "pat@example.com", null]]);
  await assert.rejects(t.health.verifyEmail(A, { challenge: again.challenge, code: t.code() }), e => e.status === 429);
  await assert.rejects(t.health.verifyEmail(A, { challenge: "junk", code: "123456" }), e => e.code === "bad_code");

  // The email already belongs to her from another device: she gets a session for those answers.
  const r = healthWith({ "api.find_subject": () => [{ v: B }] });
  const s = await r.health.startEmail(A, { email: "pat@example.com" });
  const out = await r.health.verifyEmail(A, { challenge: s.challenge, code: r.code() });
  assert.equal(out.status, "resumed");
  assert.equal(r.health.subjectFromToken(out.session.token), B);
  assert.equal(r.db.calls.some(c => c[0] === "api.attach_identity"), false);
});

test("consent input is checked before it reaches the database", async () => {
  const t = healthWith({ "api.record_consent": () => [{ v: 1 }], "api.consent_status": () => [{ v: { policies: {}, active: [], has_email: false } }] });
  const bad = (input, field) => assert.rejects(t.health.grantConsent(A, input), e => e.status === 400 && e.details.some(d => d.field === field));
  await bad({ kind: "everything", policyVersion: "v1" }, "kind");
  await bad({ kind: "collect_health" }, "policyVersion");
  await bad({ kind: "collect_health", policyVersion: "v1", recipient: "shed" }, "recipient");
  await bad({ kind: "share_health", policyVersion: "v1" }, "recipient");
  await bad({ kind: "share_health", policyVersion: "v1", recipient: "skinnyrx" }, "recipient"); // an excluded partner
  await bad({ kind: "collect_health", policyVersion: "v1", surface: "support" }, "surface"); // staff only
  assert.equal(t.db.calls.length, 0);
  await t.health.grantConsent(A, { kind: "share_health", policyVersion: "v1", recipient: "shed", surface: "android" });
  assert.deepEqual(t.db.calls[0], ["api.record_consent", [A, "share_health", "v1", "shed", "android", "{}"]]);

  // Taking consent back works for a partner that is no longer listed, but not for a made up one.
  const w = healthWith({ "api.withdraw_consent": () => [{ v: { handoffs_deleted: 0, recommendations_deleted: 0, intakes_deleted: 0, reminders_switched_off: 0 } }], "api.consent_status": () => [{ v: { policies: {}, active: [], has_email: false } }] });
  await w.health.withdrawConsent(A, { kind: "share_health", recipient: "skinnyrx" });
  assert.deepEqual(w.db.calls[0], ["api.withdraw_consent", [A, "share_health", "skinnyrx", "web"]]);
  await assert.rejects(w.health.withdrawConsent(A, { kind: "share_health", recipient: "made-up" }), e => e.status === 400);
});

test("the code email and session lifetime", () => {
  const m = codeEmail({ to: "a@example.com", code: "123456", minutes: 15 });
  assert.deepEqual(copyProblems(m.subject + m.text), []);
  assert.match(m.text, /123456/);
  const t = healthWith();
  assert.equal(t.health.subjectFromToken("junk"), null);
});

test("reminder job: marks a reminder sent only when the mail left, and stops when it cannot", async () => {
  const due = [{ handoff_id: "h_1", email: "a@example.com", partner: "shed", offer: "shed-comp-sema" }, { handoff_id: "h_2", email: "b@example.com", partner: "nope", offer: "x" }];
  const run = async via => {
    const db = fakeDb({ "jobs.due_reminders": () => due, "jobs.mark_reminded": () => [] });
    const mails = [];
    const jobs = createDbJobs({ db, mailer: { send: async m => { mails.push(m); return { via }; } }, catalog, baseUrl: "https://x.test" });
    return { sent: await jobs.runReminders(), marked: db.calls.filter(c => c[0] === "jobs.mark_reminded").map(c => c[1]), mails };
  };
  const ok = await run("webhook");
  assert.deepEqual(ok.sent, ["h_1", "h_2"]);
  assert.deepEqual(ok.marked, [["h_1", "webhook"], ["h_2", "webhook"]]);
  assert.match(ok.mails[0].subject, /Shed/);
  assert.match(ok.mails[0].text, /https:\/\/x\.test\/\?return=h_1/);
  assert.match(ok.mails[1].subject, /the service/);
  const lost = await run("memory");
  assert.deepEqual([lost.sent, lost.marked, lost.mails.length], [[], [], 1]);
});
