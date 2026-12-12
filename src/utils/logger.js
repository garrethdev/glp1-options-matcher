"use strict";
/* One JSON line per event. Never log profile fields: callers pass only ids and outcomes. */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 99 };

function createLogger(level = "info", sink = line => process.stdout.write(line + "\n")) {
  const min = LEVELS[level] ?? LEVELS.info;
  const log = (lvl, msg, fields) => {
    if (LEVELS[lvl] < min) return;
    sink(JSON.stringify({ t: new Date().toISOString(), level: lvl, msg, ...fields }));
  };
  return {
    debug: (m, f) => log("debug", m, f), info: (m, f) => log("info", m, f),
    warn: (m, f) => log("warn", m, f), error: (m, f) => log("error", m, f)
  };
}

const silentLogger = createLogger("silent", () => {});

module.exports = { createLogger, silentLogger };
