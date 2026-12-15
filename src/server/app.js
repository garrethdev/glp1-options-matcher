"use strict";
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const C = require("../constants");
const { CARRIERS } = require("../profile/schema");
const { AppError, NotFoundError } = require("../errors");
const { readJsonBody, sendJson } = require("../utils/http");
const { eligiblePartners } = require("../engine/partners");
const { runReminders } = require("../handoff/reminders");
const { createStatic } = require("./static");
const { profileFromCheckin, checkinMeta } = require("../profile/checkin");
const { createRateLimiter } = require("../security/ratelimit");

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};
const CORS_HEADERS = {
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "content-type, authorization",
  "Access-Control-Expose-Headers": "x-request-id, retry-after",
  "Access-Control-Max-Age": "600"
};
const HANDOFF_ID = "([A-Za-z0-9_]{3,40})";

/* Tiny router: exact method plus a path regex. Keeps the HTTP layer dependency free.
   `health`, `jobs` and `db` are only there when the health data store is switched on. */
function createApp({ matcher, handoffs, store, mailer, cfg, logger, health = null, jobs = null, db = null, limiter = createRateLimiter(),
  webRoot = path.join(__dirname, "..", "..", "web"), clock = () => new Date() }) {
  const serveStatic = createStatic(webRoot);
  const routes = [];
  const route = (method, re, handler, opts = {}) => routes.push({ method, re, handler, ...opts });
  const allowedOrigins = new Set(cfg.allowedOrigins || []);

  /* The signed in subject for a route that needs one. */
  function need(ctx) {
    if (!health) throw new AppError("This server runs without the health data store", { code: "not_configured", status: 501 });
    if (!ctx.subject) throw new AppError("Sign in first", { code: "session_required", status: 401 });
    return ctx.subject;
  }
  function limit(key, rule) {
    const r = limiter.check(key, rule);
    if (!r.ok) { const e = new AppError("Too many requests. Try again shortly.", { code: "rate_limited", status: 429 }); e.retryAfterSec = r.retryAfterSec; throw e; }
  }
  /* Wraps a handler that works on the signed in person's own data. */
  const mine = handler => async ctx => handler(need(ctx), ctx);
  const sensitive = name => ({ ip }) => limit(`${name}:${ip}`, { limit: cfg.sensitivePerWindow, windowMs: cfg.sensitiveWindowMs });

  route("GET", /^\/v1\/health$/, async () => ({ status: 200, body: {
    ok: true, store: store.kind, partnerMode: cfg.partnerMode,
    marketplace: cfg.marketplaceApiKey && cfg.marketplaceLive ? "live with snapshot fallback" : "snapshot",
    ...(db ? { database: (await db.ping()) ? "up" : "down" } : {})
  } }));

  route("GET", /^\/v1\/meta$/, async () => ({ status: 200, body: {
    payers: C.PAYERS, goals: C.GOALS, formPrefs: C.FORM_PREFS, drugPrefs: C.DRUG_PREFS, states: C.STATES, carriers: CARRIERS,
    partners: eligiblePartners(matcher.catalog, cfg).map(id => ({ id, name: matcher.catalog.partnerById[id].name })),
    checkin: checkinMeta()
  } }));

  /* The decision itself never touches the database, so it keeps working when the store is down. */
  route("POST", /^\/v1\/match$/, async ({ body }) => ({ status: 200, body: await matcher.match(body) }));
  /* Same decision, fed with the check-in screens' own answers (bands and plain choices). */
  route("POST", /^\/v1\/checkin\/match$/, async ({ body }) => ({ status: 200, body: await matcher.match(profileFromCheckin(body)) }));

  /* ---------- a person's own data: session, consent, saved answers, email, privacy rights ---------- */

  route("POST", /^\/v1\/session$/, async ctx => {
    if (!health) throw new AppError("This server runs without the health data store", { code: "not_configured", status: 501 });
    return { status: 201, body: await health.startSession(ctx) };
  }, { before: ({ ip }) => limit(`session:${ip}`, { limit: cfg.sessionsPerHour, windowMs: 3600 * 1000 }) });

  route("GET", /^\/v1\/consent$/, mine(async (subject, ctx) => ({ status: 200, body: await health.consentStatus(subject, ctx) })));
  route("POST", /^\/v1\/consent$/, mine(async (subject, ctx) => ({ status: 200, body: await health.grantConsent(subject, ctx.body, ctx) })));
  route("POST", /^\/v1\/consent\/withdraw$/, mine(async (subject, ctx) => ({ status: 200, body: await health.withdrawConsent(subject, ctx.body, ctx) })));

  /* Match and keep: the check-in answers in, the result out, and both saved (encrypted) for
     this person. Needs consent to collect. If the store cannot be reached she still gets her
     result, with `saved: null`. */
  route("POST", /^\/v1\/me\/match$/, async ctx => {
    const subject = need(ctx);
    const answers = ctx.body && ctx.body.answers;
    if (!answers || typeof answers !== "object" || Array.isArray(answers)) throw new AppError("Body must hold the check-in answers under `answers`", { code: "bad_body", status: 400 });
    const result = await matcher.match(profileFromCheckin(answers));
    try {
      return { status: 200, body: { ...result, saved: await health.saveMatch(subject, answers, result, ctx) } };
    } catch (e) {
      if (e instanceof AppError && e.code === "store_unavailable") return { status: 200, body: { ...result, saved: null, notSaved: "store_unavailable" } };
      throw e;
    }
  });

  route("GET", /^\/v1\/me$/, async ctx => {
    const subject = need(ctx);
    return { status: 200, body: {
      consent: await health.consentStatus(subject, ctx),
      saved: await health.savedAnswers(subject, ctx),
      handoffs: await handoffs.list(ctx)
    } };
  });
  route("GET", /^\/v1\/me\/export$/, mine(async (subject, ctx) => ({ status: 200, body: await health.exportAll(subject, ctx) })));
  route("DELETE", /^\/v1\/me$/, mine(async (subject, ctx) => ({ status: 200, body: await health.erase(subject, ctx) })));

  route("POST", /^\/v1\/email\/start$/, async ctx => {
    const subject = need(ctx);
    const email = ctx.body && typeof ctx.body.email === "string" ? ctx.body.email.trim().toLowerCase() : "";
    if (email) limit(`email-to:${email}`, { limit: Math.max(1, Math.ceil(cfg.sensitivePerWindow / 2)), windowMs: cfg.sensitiveWindowMs });
    return { status: 202, body: await health.startEmail(subject, ctx.body, ctx) };
  }, { before: sensitive("email-start") });
  route("POST", /^\/v1\/email\/verify$/, mine(async (subject, ctx) => ({ status: 200, body: await health.verifyEmail(subject, ctx.body, ctx) })), { before: sensitive("email-verify") });

  /* ---------- handoffs ---------- */

  route("POST", /^\/v1\/handoffs$/, async ctx => ({ status: 201, body: await handoffs.create(ctx.body, ctx) }));
  route("GET", new RegExp(`^/v1/handoffs/${HANDOFF_ID}$`), async ctx => ({ status: 200, body: await handoffs.get(ctx.m[1], ctx) }));
  route("POST", new RegExp(`^/v1/handoffs/${HANDOFF_ID}/prescription$`), async ctx => ({ status: 200, body: await handoffs.addPrescription(ctx.m[1], ctx.body && ctx.body.rxId, ctx) }));
  route("GET", new RegExp(`^/go/${HANDOFF_ID}$`), async ctx => ({ status: 302, redirect: await handoffs.open(ctx.m[1], Object.fromEntries(ctx.url.searchParams), ctx) }));

  route("POST", /^\/v1\/reminders\/run$/, async ({ req }) => {
    if (!cfg.adminToken || req.headers["x-admin-token"] !== cfg.adminToken) throw new NotFoundError();
    if (db) {
      if (!jobs) throw new AppError("Set JOBS_DATABASE_URL to send reminders", { code: "not_configured", status: 501 });
      return { status: 200, body: { sent: await jobs.runReminders() } };
    }
    const sent = await runReminders({ store, mailer, catalog: matcher.catalog, now: clock(), afterHours: cfg.reminderAfterHours, baseUrl: cfg.publicBaseUrl, logger });
    return { status: 200, body: { sent } };
  });

  function clientIp(req) {
    if (cfg.trustProxy) {
      // Each proxy appends the address it saw, so only the last entries can be trusted. With a
      // hop count, take the entry that many from the right: the one written by the outermost
      // proxy we run behind. Without one, take the first, which a caller can forge.
      const list = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
      const fwd = cfg.trustedProxyHops > 0 ? list[list.length - cfg.trustedProxyHops] : list[0];
      if (fwd) return fwd.slice(0, 64);
    }
    return req.socket.remoteAddress || "unknown";
  }

  function bearer(req) {
    const h = req.headers.authorization;
    return typeof h === "string" && /^Bearer /i.test(h) ? h.slice(7).trim() : null;
  }

  /* Cross site calls: only origins on the list get the headers a browser needs. A call with
     no Origin (the phone app, a server) is not a browser cross site call and passes. */
  function applyCors(req, res) {
    const origin = req.headers.origin;
    if (!origin) return "none";
    res.setHeader("Vary", "Origin");
    if (!allowedOrigins.has(origin)) return "refused";
    res.setHeader("Access-Control-Allow-Origin", origin);
    for (const [k, v] of Object.entries(CORS_HEADERS)) res.setHeader(k, v);
    return "allowed";
  }

  async function handle(req, res) {
    const started = Date.now();
    const requestId = crypto.randomUUID();
    let status = 500;
    try {
      const url = new URL(req.url, "http://local");
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
      res.setHeader("X-Request-Id", requestId);
      const cors = applyCors(req, res);
      if (req.method === "OPTIONS") {
        status = cors === "allowed" ? 204 : 403;
        res.writeHead(status, { "Content-Length": 0 });
        res.end();
        return;
      }
      const matched = routes.map(r => ({ r, m: r.re.exec(url.pathname) })).filter(x => x.m);
      if (!matched.length) {
        if (req.method === "GET" && serveStatic(url.pathname, res)) { status = 200; return; }
        throw new NotFoundError();
      }
      const ip = clientIp(req);
      limit(`all:${ip}`, { limit: cfg.rateLimitPerMinute, windowMs: 60 * 1000 });
      const hit = matched.find(x => x.r.method === req.method);
      if (!hit) throw new AppError("Method not allowed", { code: "method_not_allowed", status: 405 });
      if (hit.r.before) hit.r.before({ ip });
      const body = req.method === "POST" ? await readJsonBody(req, cfg.maxBodyBytes) : undefined;
      if (req.method === "POST" && (body === null || typeof body !== "object" || Array.isArray(body))) {
        throw new AppError("Body must be a JSON object", { code: "bad_body", status: 400 });
      }
      const token = bearer(req);
      const subject = health && token ? health.subjectFromToken(token) : null;
      if (health && token && !subject) throw new AppError("Sign in again", { code: "session_expired", status: 401 });
      const out = await hit.r.handler({ req, url, m: hit.m, body, ip, subject, requestId });
      status = out.status;
      if (out.redirect) { res.writeHead(302, { Location: out.redirect, "Cache-Control": "no-store" }); res.end(); return; }
      sendJson(res, out.status, out.body);
    } catch (e) {
      const known = e instanceof AppError;
      status = known ? e.status : 500;
      if (!known && logger) logger.error("unhandled", { error: e.message, requestId });
      const extra = known && e.retryAfterSec ? { "Retry-After": String(e.retryAfterSec) } : {};
      if (!res.headersSent) sendJson(res, status, { error: { code: known ? e.code : "internal_error", message: known ? e.message : "Something went wrong", ...(e.details && known ? { details: e.details } : {}) } }, extra);
      else res.end();
    } finally {
      if (logger) logger.info("request", { method: req.method, path: req.url.split("?")[0], status, ms: Date.now() - started, requestId });
    }
  }

  return http.createServer(handle);
}

module.exports = { createApp };
