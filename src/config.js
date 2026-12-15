"use strict";
/* Environment to config. Every knob has a safe default so the demo runs with no env at all. */

const DEFAULTS = Object.freeze({
  port: 8080,
  host: "127.0.0.1",
  minPayoutUsd: 150,          // a partner must pay MORE than this to be recommendable
  payoutBasis: "high",        // "high" or "low" end of the reported payout range while payouts are unverified
  allowUncheckedWarning: false, // partners whose FDA warning letter status is "not_checked" are left out unless this is switched on
  planCopayEstimateUsd: 25,   // used only to rank a covered plan route whose copay is unknown
  maxBodyBytes: 16 * 1024,
  marketplaceApiKey: "",
  marketplaceLive: true,      // try the live CMS API when a key is set; otherwise snapshot
  marketplaceTimeoutMs: 8000,
  partnerMode: "mock",        // "mock" sends users to the local mock partner; "live" to the placeholder affiliate links
  publicBaseUrl: "",
  dataDir: "",                // where handoffs and the mail outbox persist; empty keeps them in memory
  reminderAfterHours: 24,
  reminderIntervalMs: 15 * 60 * 1000,
  mailWebhookUrl: "",         // e.g. an n8n webhook; outbox file is the fallback
  logLevel: "info"
});

function num(v, d) { const n = Number(v); return v === undefined || v === "" || !Number.isFinite(n) ? d : n; }
function bool(v, d) { if (v === undefined || v === "") return d; return /^(1|true|yes|on)$/i.test(String(v)); }

function loadConfig(env = process.env, overrides = {}) {
  const basis = env.PAYOUT_BASIS === "low" ? "low" : DEFAULTS.payoutBasis;
  const cfg = {
    port: num(env.PORT, DEFAULTS.port),
    host: env.HOST || DEFAULTS.host,
    minPayoutUsd: num(env.MIN_PAYOUT_USD, DEFAULTS.minPayoutUsd),
    payoutBasis: basis,
    allowUncheckedWarning: bool(env.ALLOW_UNCHECKED_WARNING, DEFAULTS.allowUncheckedWarning),
    planCopayEstimateUsd: num(env.PLAN_COPAY_ESTIMATE_USD, DEFAULTS.planCopayEstimateUsd),
    maxBodyBytes: num(env.MAX_BODY_BYTES, DEFAULTS.maxBodyBytes),
    marketplaceApiKey: env.MARKETPLACE_API_KEY || DEFAULTS.marketplaceApiKey,
    marketplaceLive: bool(env.MARKETPLACE_LIVE, DEFAULTS.marketplaceLive),
    marketplaceTimeoutMs: num(env.MARKETPLACE_TIMEOUT_MS, DEFAULTS.marketplaceTimeoutMs),
    partnerMode: env.PARTNER_MODE === "live" ? "live" : DEFAULTS.partnerMode,
    publicBaseUrl: env.PUBLIC_BASE_URL || DEFAULTS.publicBaseUrl,
    dataDir: env.DATA_DIR || DEFAULTS.dataDir,
    reminderAfterHours: num(env.REMINDER_AFTER_HOURS, DEFAULTS.reminderAfterHours),
    reminderIntervalMs: num(env.REMINDER_INTERVAL_MS, DEFAULTS.reminderIntervalMs),
    mailWebhookUrl: env.MAIL_WEBHOOK_URL || DEFAULTS.mailWebhookUrl,
    logLevel: env.LOG_LEVEL || DEFAULTS.logLevel
  };
  return Object.freeze({ ...cfg, ...overrides });
}

/* The subset the pure engine needs. Safe to ship to the browser. */
function engineConfig(cfg = DEFAULTS) {
  return {
    minPayoutUsd: cfg.minPayoutUsd,
    payoutBasis: cfg.payoutBasis,
    allowUncheckedWarning: cfg.allowUncheckedWarning,
    planCopayEstimateUsd: cfg.planCopayEstimateUsd
  };
}

module.exports = { loadConfig, engineConfig, DEFAULTS };
