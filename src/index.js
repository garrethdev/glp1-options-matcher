"use strict";
const fs = require("fs");
const { loadConfig, engineConfig } = require("./config");
const { createLogger } = require("./utils/logger");
const { defaultCatalog } = require("./data");
const { createMatcher } = require("./matcher");
const { createMarketplaceProvider } = require("./providers/marketplace/provider");
const { createStore } = require("./handoff/store");
const { createMailer } = require("./handoff/mailer");
const { createHandoffService } = require("./handoff/service");
const { createDbHandoffService } = require("./handoff/dbService");
const { runReminders } = require("./handoff/reminders");
const { createApp } = require("./server/app");
const { createDb } = require("./db/client");
const { createEnvelope, parseKey, parseOldKeys } = require("./security/envelope");
const { createSigner } = require("./security/tokens");
const { createRateLimiter } = require("./security/ratelimit");
const { createHealthService } = require("./health/service");
const { createDbJobs } = require("./jobs/dbJobs");
const { version: ENGINE_VERSION } = require("../package.json");

/* TLS for the database connection. Verification is on unless DATABASE_SSL=false, which is
   only for a database on the same machine. */
function sslOptions(cfg) {
  if (!cfg.databaseSsl) return false;
  const raw = cfg.databaseCaCert;
  if (!raw) return { rejectUnauthorized: true };
  return { rejectUnauthorized: true, ca: raw.includes("BEGIN CERTIFICATE") ? raw : fs.readFileSync(raw, "utf8") };
}

/* The health data store is all or nothing: with a database URL, every secret it needs must
   be there too, or the server refuses to start rather than run half protected. */
function buildHealthStore({ cfg, catalog, mailer, log, clock, pgImpl }) {
  const missing = ["healthDataKey", "healthDataKeyId", "sessionSecret"].filter(k => !cfg[k])
    .map(k => ({ healthDataKey: "HEALTH_DATA_KEY", healthDataKeyId: "HEALTH_DATA_KEY_ID", sessionSecret: "SESSION_SECRET" }[k]));
  if (missing.length) throw new Error(`DATABASE_URL is set, so these are needed too: ${missing.join(", ")}`);
  const envelope = createEnvelope({ keyId: cfg.healthDataKeyId, key: parseKey(cfg.healthDataKey, "HEALTH_DATA_KEY"), oldKeys: parseOldKeys(cfg.healthDataOldKeys) });
  const signer = createSigner({ secret: cfg.sessionSecret, clock });
  const ssl = sslOptions(cfg);
  const db = createDb({ connectionString: cfg.databaseUrl, ssl, logger: log, pgImpl });
  const health = createHealthService({ db, envelope, signer, mailer, catalog, cfg, engineVersion: ENGINE_VERSION, clock, logger: log });
  const handoffs = createDbHandoffService({ db, envelope, catalog, mode: cfg.partnerMode, baseUrl: cfg.publicBaseUrl });
  const jobsDb = cfg.jobsDatabaseUrl ? createDb({ connectionString: cfg.jobsDatabaseUrl, ssl, max: 2, logger: log, pgImpl }) : null;
  const jobs = jobsDb ? createDbJobs({ db: jobsDb, mailer, catalog, baseUrl: cfg.publicBaseUrl, logger: log }) : null;
  return { db, jobsDb, health, handoffs, jobs };
}

/* Production wiring. Everything is injectable so tests can swap the clock, fetch, store or mailer. */
function buildService({ env = process.env, overrides = {}, fetchImpl, clock = () => new Date(), logger, pgImpl } = {}) {
  const cfg = loadConfig(env, { adminToken: env.ADMIN_TOKEN || "", ...overrides });
  const log = logger || createLogger(cfg.logLevel);
  const catalog = defaultCatalog();
  const marketplace = createMarketplaceProvider({ apiKey: cfg.marketplaceApiKey, live: cfg.marketplaceLive, timeoutMs: cfg.marketplaceTimeoutMs, fetchImpl, logger: log, catalog });
  const matcher = createMatcher({ catalog, providers: [marketplace], cfg: engineConfig(cfg), clock });
  const mailer = createMailer({ webhookUrl: cfg.mailWebhookUrl, dataDir: cfg.dataDir, logger: log, fetchImpl });
  const limiter = createRateLimiter({ clock: () => clock().getTime() });
  const hs = cfg.databaseUrl ? buildHealthStore({ cfg, catalog, mailer, log, clock, pgImpl }) : null;
  const store = hs ? { kind: "postgres" } : createStore({ dataDir: cfg.dataDir, logger: log });
  const handoffs = hs ? hs.handoffs : createHandoffService({ store, catalog, mode: cfg.partnerMode, baseUrl: cfg.publicBaseUrl, clock });
  const server = createApp({ matcher, handoffs, store, mailer, cfg, logger: log, clock, limiter, health: hs ? hs.health : null, jobs: hs ? hs.jobs : null, db: hs ? hs.db : null });
  async function close() {
    await new Promise(r => server.close(() => r()));
    if (hs) { await hs.db.close(); if (hs.jobsDb) await hs.jobsDb.close(); }
  }
  return { cfg, catalog, matcher, store, mailer, handoffs, server, logger: log, health: hs ? hs.health : null, jobs: hs ? hs.jobs : null, db: hs ? hs.db : null, jobsDb: hs ? hs.jobsDb : null, close };
}

function start(opts) {
  const svc = buildService(opts);
  const timers = [];
  const every = (ms, name, fn) => { const t = setInterval(() => fn().catch(e => svc.logger.error(name, { error: e.code || e.message })), ms); t.unref(); timers.push(t); };
  if (svc.jobs) {
    every(svc.cfg.reminderIntervalMs, "reminders_failed", () => svc.jobs.runReminders());
    every(svc.cfg.purgeIntervalMs, "purge_failed", () => svc.jobs.purge());
  } else if (!svc.db) {
    every(svc.cfg.reminderIntervalMs, "reminders_failed", () => runReminders({ store: svc.store, mailer: svc.mailer, catalog: svc.catalog, afterHours: svc.cfg.reminderAfterHours, baseUrl: svc.cfg.publicBaseUrl, logger: svc.logger }));
  } else {
    svc.logger.warn("jobs_off", { reason: "JOBS_DATABASE_URL is not set, so no reminder is sent and the purge relies on the database schedule" });
  }
  svc.server.listen(svc.cfg.port, svc.cfg.host, () => svc.logger.info("listening", { url: `http://${svc.cfg.host}:${svc.server.address().port}`, store: svc.store.kind }));
  const stop = () => { timers.forEach(clearInterval); svc.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return svc;
}

module.exports = { buildService, start, ...require("./engine"), createMatcher, defaultCatalog };

if (require.main === module) start();
