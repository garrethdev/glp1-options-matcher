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
  logLevel: "info",
  // The health data store. Leave databaseUrl empty to run without it (demo, engine only).
  databaseUrl: "",            // Postgres URL for role matcher_api
  jobsDatabaseUrl: "",        // Postgres URL for role matcher_jobs (reminders and the purge)
  databaseSsl: true,          // verify the server certificate; false only for a local database
  databaseCaCert: "",         // PEM text or a file path, for a host whose CA is not in the system store
  healthDataKey: "",          // 32 bytes as hex or base64. Never stored in the database
  healthDataKeyId: "",        // short id for that key, for example k1
  healthDataOldKeys: "",      // "k0:<key>,..." keys that may still decrypt older rows
  sessionSecret: "",          // signs session tokens and email challenges; at least 32 characters
  sessionTtlHours: 24 * 30,
  emailCodeTtlMinutes: 15,
  allowedOrigins: Object.freeze([]), // browser origins allowed to call the API from another site
  trustProxy: false,          // read the caller's address from X-Forwarded-For (only behind your own proxy)
  trustedProxyHops: 0,        // with trustProxy: how many proxies sit in front. 0 takes the first address in the header
  rateLimitPerMinute: 0,      // per address, all API routes. 0 is off; defaults to 120 when the store is on
  sensitivePerWindow: 10,     // per address: email codes and code checks
  sensitiveWindowMs: 15 * 60 * 1000,
  sessionsPerHour: 60,        // per address: new sessions
  purgeIntervalMs: 24 * 60 * 60 * 1000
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
    logLevel: env.LOG_LEVEL || DEFAULTS.logLevel,
    databaseUrl: env.DATABASE_URL || DEFAULTS.databaseUrl,
    jobsDatabaseUrl: env.JOBS_DATABASE_URL || DEFAULTS.jobsDatabaseUrl,
    databaseSsl: bool(env.DATABASE_SSL, DEFAULTS.databaseSsl),
    databaseCaCert: env.DATABASE_CA_CERT || DEFAULTS.databaseCaCert,
    healthDataKey: env.HEALTH_DATA_KEY || DEFAULTS.healthDataKey,
    healthDataKeyId: env.HEALTH_DATA_KEY_ID || DEFAULTS.healthDataKeyId,
    healthDataOldKeys: env.HEALTH_DATA_OLD_KEYS || DEFAULTS.healthDataOldKeys,
    sessionSecret: env.SESSION_SECRET || DEFAULTS.sessionSecret,
    sessionTtlHours: num(env.SESSION_TTL_HOURS, DEFAULTS.sessionTtlHours),
    emailCodeTtlMinutes: num(env.EMAIL_CODE_TTL_MINUTES, DEFAULTS.emailCodeTtlMinutes),
    allowedOrigins: Object.freeze(String(env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim().replace(/\/$/, "")).filter(Boolean)),
    trustProxy: bool(env.TRUST_PROXY, DEFAULTS.trustProxy),
    trustedProxyHops: Math.max(0, Math.floor(num(env.TRUSTED_PROXY_HOPS, DEFAULTS.trustedProxyHops))),
    rateLimitPerMinute: num(env.RATE_LIMIT_PER_MINUTE, env.DATABASE_URL ? 120 : DEFAULTS.rateLimitPerMinute),
    sensitivePerWindow: num(env.SENSITIVE_PER_WINDOW, DEFAULTS.sensitivePerWindow),
    sensitiveWindowMs: num(env.SENSITIVE_WINDOW_MS, DEFAULTS.sensitiveWindowMs),
    sessionsPerHour: num(env.SESSIONS_PER_HOUR, DEFAULTS.sessionsPerHour),
    purgeIntervalMs: num(env.PURGE_INTERVAL_MS, DEFAULTS.purgeIntervalMs)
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
