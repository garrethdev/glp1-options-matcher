"use strict";
/* Fixed window counters kept in memory. One process only: with several instances each keeps
   its own count, so put the edge limit in front as well. `limit` 0 switches a check off. */
function createRateLimiter({ clock = () => Date.now(), maxKeys = 50000 } = {}) {
  const hits = new Map();

  function prune(now) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    if (hits.size > maxKeys) hits.clear();
  }

  /* Counts one hit. { ok, retryAfterSec }. */
  function check(key, { limit, windowMs }) {
    if (!limit) return { ok: true, retryAfterSec: 0 };
    const now = clock();
    if (hits.size > maxKeys) prune(now);
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) { entry = { count: 0, resetAt: now + windowMs }; hits.set(key, entry); }
    entry.count += 1;
    if (entry.count <= limit) return { ok: true, retryAfterSec: 0 };
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }

  return { check, size: () => hits.size, prune: () => prune(clock()) };
}

module.exports = { createRateLimiter };
