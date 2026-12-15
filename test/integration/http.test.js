"use strict";
/* HTTP tests against a real server on a random port: every route, status codes, error shapes,
   security headers, body limits, and fuzzed bodies that must never cause a 500. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildService } = require("../../src");
const { silentLogger } = require("../../src/utils/logger");
const { rngFor, CASES, fail } = require("../helpers/seed");

let svc, base, now = new Date("2026-12-12T12:00:00Z");

test.before(async () => {
  svc = buildService({ env: { ADMIN_TOKEN: "t0ken", PARTNER_MODE: "mock" }, overrides: { port: 0, publicBaseUrl: "" }, clock: () => now, logger: silentLogger });
  await new Promise(r => svc.server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${svc.server.address().port}`;
});
test.after(() => new Promise(r => svc.server.close(r)));

const post = (p, body, headers = {}) => fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });

test("health and meta", async () => {
  const h = await (await fetch(base + "/v1/health")).json();
  assert.deepEqual(h, { ok: true, store: "memory", partnerMode: "mock", marketplace: "snapshot" });
  const m = await (await fetch(base + "/v1/meta")).json();
  assert.deepEqual(m.partners.map(p => p.id).sort(), ["embody", "noom-med", "shed", "trimrx", "yucca"]);
  assert.deepEqual(m.checkin.coverage, ["none", "job", "marketplace", "medicare", "medicaid", "tricare", "federal"]);
  assert.equal(m.checkin.states.length, 51);
});

test("check-in match: the screens' own answers in, cards out, bad answers named", async () => {
  const ok = await post("/v1/checkin/match", { state: "Ohio", age: "50_59", heightFt: 5, heightIn: 5, weightLb: 182, prefer: "shot", compounded: true, coverage: "none", budget: "150_300", history: ["none"] });
  assert.equal(ok.status, 200);
  const r = await ok.json();
  assert.equal(r.status, "recommended");
  assert.equal(r.options.length, 3);
  assert.deepEqual(r.options[0], r.recommendation);
  const stop = await (await post("/v1/checkin/match", { state: "Ohio", history: ["pancreatitis"] })).json();
  assert.equal(stop.status, "see_doctor");
  const bad = await post("/v1/checkin/match", { state: "Ohio", doctor: "yes", budget: "lots" });
  assert.equal(bad.status, 400);
  assert.deepEqual((await bad.json()).error.details.map(d => d.field).sort(), ["budget", "doctor"]);
});

test("match: 200 with a recommendation, 400 naming every bad field", async () => {
  const ok = await post("/v1/match", { state: "AZ", payer: "medicare", goal: "weight", date: "2026-12-12" });
  assert.equal(ok.status, 200);
  const r = await ok.json();
  assert.equal(r.recommendation.price.route, "bridge");
  const bad = await post("/v1/match", { state: "ZZ", payer: "medicare", goal: "weight", extra: 1 });
  assert.equal(bad.status, 400);
  const e = await bad.json();
  assert.deepEqual(e.error.details.map(d => d.field).sort(), ["extra", "state"]);
});

test("transport errors: bad JSON 400, too large 413, unknown 404, wrong method 405", async () => {
  assert.equal((await post("/v1/match", "{not json")).status, 400);
  assert.equal((await post("/v1/match", JSON.stringify({ state: "FL", pad: "x".repeat(40000) }))).status, 413);
  assert.equal((await fetch(base + "/v1/nope")).status, 404);
  assert.equal((await fetch(base + "/v1/match")).status, 405);
  for (const raw of ["null", "[]", "5", "\"x\""]) {
    const r = await post("/v1/handoffs", raw);
    assert.equal(r.status, 400, raw);
    assert.equal((await r.json()).error.code, "bad_body", raw);
  }
});

test("security headers and static files, with no path traversal", async () => {
  const r = await fetch(base + "/");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy"), /default-src 'self'/);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(await r.text(), /GLP-1 Options Matcher/);
  assert.equal((await fetch(base + "/vendor/matcher.bundle.js")).status, 200);
  for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2fsrc%2findex.js", "/%00"]) assert.equal((await fetch(base + p)).status, 404, p);
});

test("full handoff over HTTP: create, redirect with allowed prefill only, prescription ID, reminder", async () => {
  const created = await post("/v1/handoffs", { offerId: "noom-foundayo", email: "pat@example.com", remindConsent: true });
  assert.equal(created.status, 201);
  const h = await created.json();
  const go = await fetch(`${base}${h.goUrl}?state=FL&goal=weight&weightLb=200`, { redirect: "manual" });
  assert.equal(go.status, 302);
  const loc = go.headers.get("location");
  assert.equal(loc, `/mock-partner.html?state=FL&goal=weight&partner=noom-med&ref=${h.id}`);
  assert.equal((await fetch(base + loc)).status, 200);
  assert.equal((await post(`/v1/handoffs/${h.id}/prescription`, { rxId: "no" })).status, 400);
  assert.equal((await post(`/v1/handoffs/h_nothere/prescription`, { rxId: "RX-12345" })).status, 404);

  assert.equal((await post("/v1/reminders/run", {})).status, 404, "hidden without the admin token");
  now = new Date("2026-12-14T12:00:00Z");
  const run = await (await post("/v1/reminders/run", {}, { "x-admin-token": "t0ken" })).json();
  assert.deepEqual(run.sent, [h.id]);
  assert.equal(svc.mailer.memoryOutbox.at(-1).to, "pat@example.com");

  const done = await (await post(`/v1/handoffs/${h.id}/prescription`, { rxId: "rx-777777" })).json();
  assert.equal(done.status, "completed");
  assert.equal(done.rxId, "RX-777777");
  assert.equal((await (await fetch(`${base}/v1/handoffs/${h.id}`)).json()).status, "completed");
});

test("fuzzed request bodies only ever get 200, 400 or 413, never 500", async () => {
  const rng = rngFor("http-fuzz");
  const junk = () => rng.pick([null, true, 0, -1, 1e9, "", "x", "FL", [], {}, { a: 1 }, "2026-02-30", "\u0000", "<script>", NaN]);
  const fields = ["state", "payer", "goal", "zip", "carrier", "issuer", "budgetUsd", "heightIn", "weightLb", "age", "date", "compounded", "formPref", "drugPref", "__proto__", "constructor"];
  const n = Math.min(CASES, 150);
  for (let i = 0; i < n; i++) {
    let body;
    if (rng.bool(0.15)) body = rng.pick(["[]", "null", "\"str\"", "{", "{\"state\":", "1"]);
    else {
      const o = { state: "FL", payer: "none", goal: "weight" };
      for (const f of rng.subset(fields, 0.3)) o[f] = junk();
      body = JSON.stringify(o);
    }
    const r = await post(rng.bool(0.8) ? "/v1/match" : "/v1/handoffs", body);
    assert.ok([200, 201, 400, 404, 413].includes(r.status), fail("http-fuzz", i, body, `status ${r.status}`));
    await r.arrayBuffer();
  }
});

test("the stored data routes say so plainly when the server runs without the health data store", async () => {
  for (const [method, p] of [["POST", "/v1/session"], ["GET", "/v1/me"], ["GET", "/v1/consent"], ["POST", "/v1/consent"], ["GET", "/v1/me/export"], ["DELETE", "/v1/me"], ["POST", "/v1/email/start"], ["POST", "/v1/me/match"]]) {
    const res = await fetch(base + p, { method, headers: { "Content-Type": "application/json", Authorization: "Bearer anything" }, body: method === "POST" ? "{}" : undefined });
    assert.equal(res.status, 501, `${method} ${p}`);
    assert.equal((await res.json()).error.code, "not_configured");
  }
});

test("every answer carries a request id", async () => {
  const a = await fetch(base + "/v1/health"), b = await fetch(base + "/v1/nope");
  assert.match(a.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
  assert.notEqual(a.headers.get("x-request-id"), b.headers.get("x-request-id"));
});

test("cross site calls: only listed origins get an answer a browser will accept", async () => {
  const s = buildService({ env: { ALLOWED_ORIGINS: "https://app.example.com, https://www.example.com/" }, overrides: { port: 0 }, logger: silentLogger });
  await new Promise(r => s.server.listen(0, "127.0.0.1", r));
  const b = `http://127.0.0.1:${s.server.address().port}`;
  try {
    const pre = await fetch(b + "/v1/match", { method: "OPTIONS", headers: { Origin: "https://app.example.com", "Access-Control-Request-Method": "POST" } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get("access-control-allow-origin"), "https://app.example.com");
    assert.match(pre.headers.get("access-control-allow-headers"), /authorization/);
    assert.match(pre.headers.get("access-control-allow-methods"), /DELETE/);
    const ok = await fetch(b + "/v1/health", { headers: { Origin: "https://www.example.com" } });
    assert.equal(ok.headers.get("access-control-allow-origin"), "https://www.example.com");
    assert.equal(ok.headers.get("vary"), "Origin");
    const other = await fetch(b + "/v1/health", { headers: { Origin: "https://evil.example.net" } });
    assert.equal(other.headers.get("access-control-allow-origin"), null);
    const near = await fetch(b + "/v1/health", { headers: { Origin: "https://app.example.com.evil.net" } });
    assert.equal(near.headers.get("access-control-allow-origin"), null);
    assert.equal((await fetch(b + "/v1/match", { method: "OPTIONS", headers: { Origin: "https://evil.example.net" } })).status, 403);
    const none = await fetch(b + "/v1/health");
    assert.equal(none.status, 200);
    assert.equal(none.headers.get("access-control-allow-origin"), null);
  } finally { await s.close(); }
  const closed = await fetch(base + "/v1/health", { headers: { Origin: "https://app.example.com" } });
  assert.equal(closed.headers.get("access-control-allow-origin"), null, "no list, no cross site access");
});

test("rate limit: per caller, with a Retry-After, and the proxy header is trusted only when told to", async () => {
  const s = buildService({ env: { RATE_LIMIT_PER_MINUTE: "3" }, overrides: { port: 0 }, logger: silentLogger });
  await new Promise(r => s.server.listen(0, "127.0.0.1", r));
  const b = `http://127.0.0.1:${s.server.address().port}`;
  try {
    const hit = h => fetch(b + "/v1/health", { headers: h });
    assert.deepEqual([(await hit()).status, (await hit()).status, (await hit()).status], [200, 200, 200]);
    const blocked = await hit({ "X-Forwarded-For": "203.0.113.9" });
    assert.equal(blocked.status, 429, "a forged forwarded address does not get a fresh allowance");
    assert.ok(Number(blocked.headers.get("retry-after")) >= 1);
    assert.equal((await blocked.json()).error.code, "rate_limited");
    assert.equal((await fetch(b + "/")).status, 200, "the static page is not counted");
  } finally { await s.close(); }
  const p = buildService({ env: { RATE_LIMIT_PER_MINUTE: "1", TRUST_PROXY: "true" }, overrides: { port: 0 }, logger: silentLogger });
  await new Promise(r => p.server.listen(0, "127.0.0.1", r));
  const pb = `http://127.0.0.1:${p.server.address().port}`;
  try {
    const from = ip => fetch(pb + "/v1/health", { headers: { "X-Forwarded-For": `${ip}, 10.0.0.1` } });
    assert.deepEqual([(await from("203.0.113.1")).status, (await from("203.0.113.2")).status, (await from("203.0.113.1")).status], [200, 200, 429]);
  } finally { await p.close(); }
  // With a hop count the address comes from the right, so a caller cannot forge a fresh one.
  const h = buildService({ env: { RATE_LIMIT_PER_MINUTE: "1", TRUST_PROXY: "true", TRUSTED_PROXY_HOPS: "2" }, overrides: { port: 0 }, logger: silentLogger });
  await new Promise(r => h.server.listen(0, "127.0.0.1", r));
  const hb = `http://127.0.0.1:${h.server.address().port}`;
  try {
    const via = (forged, real) => fetch(hb + "/v1/health", { headers: { "X-Forwarded-For": `${forged}, ${real}, 10.0.0.1` } });
    assert.deepEqual([(await via("198.51.100.1", "203.0.113.9")).status, (await via("198.51.100.2", "203.0.113.9")).status], [200, 429],
      "a forged first address does not get a fresh allowance");
    assert.equal((await via("198.51.100.1", "203.0.113.10")).status, 200, "another real caller has its own allowance");
    const short = await fetch(hb + "/v1/health", { headers: { "X-Forwarded-For": "203.0.113.77" } });
    assert.ok([200, 429].includes(short.status), "a header shorter than the hop count falls back to the socket address");
  } finally { await h.close(); }
});
