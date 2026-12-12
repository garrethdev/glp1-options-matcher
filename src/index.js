"use strict";
const { loadConfig, engineConfig } = require("./config");
const { createLogger } = require("./utils/logger");
const { defaultCatalog } = require("./data");
const { createMatcher } = require("./matcher");
const { createMarketplaceProvider } = require("./providers/marketplace/provider");
const { createStore } = require("./handoff/store");
const { createMailer } = require("./handoff/mailer");
const { createHandoffService } = require("./handoff/service");
const { runReminders } = require("./handoff/reminders");
const { createApp } = require("./server/app");

/* Production wiring. Everything is injectable so tests can swap the clock, fetch, store or mailer. */
function buildService({ env = process.env, overrides = {}, fetchImpl, clock = () => new Date(), logger } = {}) {
  const cfg = loadConfig(env, { adminToken: env.ADMIN_TOKEN || "", ...overrides });
  const log = logger || createLogger(cfg.logLevel);
  const catalog = defaultCatalog();
  const marketplace = createMarketplaceProvider({ apiKey: cfg.marketplaceApiKey, live: cfg.marketplaceLive, timeoutMs: cfg.marketplaceTimeoutMs, fetchImpl, logger: log, catalog });
  const matcher = createMatcher({ catalog, providers: [marketplace], cfg: engineConfig(cfg), clock });
  const store = createStore({ dataDir: cfg.dataDir, logger: log });
  const mailer = createMailer({ webhookUrl: cfg.mailWebhookUrl, dataDir: cfg.dataDir, logger: log, fetchImpl });
  const handoffs = createHandoffService({ store, catalog, mode: cfg.partnerMode, baseUrl: cfg.publicBaseUrl, clock });
  const server = createApp({ matcher, handoffs, store, mailer, cfg, logger: log, clock });
  return { cfg, catalog, matcher, store, mailer, handoffs, server, logger: log };
}

function start(opts) {
  const svc = buildService(opts);
  const timer = setInterval(() => {
    runReminders({ store: svc.store, mailer: svc.mailer, catalog: svc.catalog, afterHours: svc.cfg.reminderAfterHours, baseUrl: svc.cfg.publicBaseUrl, logger: svc.logger })
      .catch(e => svc.logger.error("reminders_failed", { error: e.message }));
  }, svc.cfg.reminderIntervalMs);
  timer.unref();
  svc.server.listen(svc.cfg.port, svc.cfg.host, () => svc.logger.info("listening", { url: `http://${svc.cfg.host}:${svc.server.address().port}` }));
  const stop = () => { clearInterval(timer); svc.server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  return svc;
}

module.exports = { buildService, start, ...require("./engine"), createMatcher, defaultCatalog };

if (require.main === module) start();
