"use strict";
const http = require("http");
const path = require("path");
const C = require("../constants");
const { CARRIERS } = require("../profile/schema");
const { AppError, NotFoundError } = require("../errors");
const { readJsonBody, sendJson } = require("../utils/http");
const { eligiblePartners } = require("../engine/partners");
const { runReminders } = require("../handoff/reminders");
const { createStatic } = require("./static");
const { profileFromCheckin, checkinMeta } = require("../profile/checkin");

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
};

/* Tiny router: exact method plus a path regex. Keeps the service dependency free. */
function createApp({ matcher, handoffs, store, mailer, cfg, logger, webRoot = path.join(__dirname, "..", "..", "web"), clock = () => new Date() }) {
  const serveStatic = createStatic(webRoot);
  const routes = [];
  const route = (method, re, handler) => routes.push({ method, re, handler });

  route("GET", /^\/v1\/health$/, async () => ({ status: 200, body: {
    ok: true, store: store.kind, partnerMode: cfg.partnerMode,
    marketplace: cfg.marketplaceApiKey && cfg.marketplaceLive ? "live with snapshot fallback" : "snapshot"
  } }));

  route("GET", /^\/v1\/meta$/, async () => ({ status: 200, body: {
    payers: C.PAYERS, goals: C.GOALS, formPrefs: C.FORM_PREFS, drugPrefs: C.DRUG_PREFS, states: C.STATES, carriers: CARRIERS,
    partners: eligiblePartners(matcher.catalog, cfg).map(id => ({ id, name: matcher.catalog.partnerById[id].name })),
    checkin: checkinMeta()
  } }));

  route("POST", /^\/v1\/match$/, async ({ body }) => ({ status: 200, body: await matcher.match(body) }));
  /* Same decision, fed with the check-in screens' own answers (bands and plain choices). */
  route("POST", /^\/v1\/checkin\/match$/, async ({ body }) => ({ status: 200, body: await matcher.match(profileFromCheckin(body)) }));
  route("POST", /^\/v1\/handoffs$/, async ({ body }) => ({ status: 201, body: await handoffs.create(body) }));
  route("GET", /^\/v1\/handoffs\/([A-Za-z0-9_]{3,40})$/, async ({ m }) => ({ status: 200, body: await handoffs.get(m[1]) }));
  route("POST", /^\/v1\/handoffs\/([A-Za-z0-9_]{3,40})\/prescription$/, async ({ m, body }) => ({ status: 200, body: await handoffs.addPrescription(m[1], body && body.rxId) }));
  route("GET", /^\/go\/([A-Za-z0-9_]{3,40})$/, async ({ m, url }) => ({ status: 302, redirect: await handoffs.open(m[1], Object.fromEntries(url.searchParams)) }));
  route("POST", /^\/v1\/reminders\/run$/, async ({ req }) => {
    if (!cfg.adminToken || req.headers["x-admin-token"] !== cfg.adminToken) throw new NotFoundError();
    const sent = await runReminders({ store, mailer, catalog: matcher.catalog, now: clock(), afterHours: cfg.reminderAfterHours, baseUrl: cfg.publicBaseUrl, logger });
    return { status: 200, body: { sent } };
  });

  async function handle(req, res) {
    const started = Date.now();
    let status = 500;
    try {
      const url = new URL(req.url, "http://local");
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
      const matched = routes.map(r => ({ r, m: r.re.exec(url.pathname) })).filter(x => x.m);
      if (!matched.length) {
        if (req.method === "GET" && serveStatic(url.pathname, res)) { status = 200; return; }
        throw new NotFoundError();
      }
      const hit = matched.find(x => x.r.method === req.method);
      if (!hit) throw new AppError("Method not allowed", { code: "method_not_allowed", status: 405 });
      const body = req.method === "POST" ? await readJsonBody(req, cfg.maxBodyBytes) : undefined;
      if (req.method === "POST" && (body === null || typeof body !== "object" || Array.isArray(body))) {
        throw new AppError("Body must be a JSON object", { code: "bad_body", status: 400 });
      }
      const out = await hit.r.handler({ req, url, m: hit.m, body });
      status = out.status;
      if (out.redirect) { res.writeHead(302, { Location: out.redirect, "Cache-Control": "no-store" }); res.end(); return; }
      sendJson(res, out.status, out.body);
    } catch (e) {
      const known = e instanceof AppError;
      status = known ? e.status : 500;
      if (!known && logger) logger.error("unhandled", { error: e.message });
      if (!res.headersSent) sendJson(res, status, { error: { code: known ? e.code : "internal_error", message: known ? e.message : "Something went wrong", ...(e.details && known ? { details: e.details } : {}) } });
      else res.end();
    } finally {
      if (logger) logger.info("request", { method: req.method, path: req.url.split("?")[0], status, ms: Date.now() - started });
    }
  }

  return http.createServer(handle);
}

module.exports = { createApp };
