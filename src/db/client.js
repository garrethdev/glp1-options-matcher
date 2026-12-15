"use strict";
/* The only way the app talks to the health data store: it calls functions in schema api (as
   role matcher_api) or schema jobs (as role matcher_jobs) and nothing else. `pg` is loaded
   only when a database URL is set, so the demo and the engine still run with no dependency. */
const { AppError, NotFoundError } = require("../errors");

const FUNCTION_NAME = /^(api|jobs)\.[a-z_]{1,60}$/;
const PREFIXED = /^(not_found|invalid|consent_required|identity_in_use): ?([\s\S]*)$/;

/* Database errors to the app's own. Only the fixed words our functions raise are passed on;
   anything else is logged by code and answered as "not available", so no SQL text leaks. */
function mapDbError(e, logger) {
  if (e instanceof AppError) return e;
  const hit = PREFIXED.exec(typeof e.message === "string" ? e.message : "");
  if (hit) {
    const [, word, rest] = hit;
    if (word === "not_found") return new NotFoundError("Not found");
    if (word === "invalid") return new AppError(`Invalid input: ${rest}`, { code: "invalid", status: 400 });
    if (word === "consent_required") return new AppError(`Consent is needed first: ${rest}`, { code: "consent_required", status: 403, details: { needs: rest } });
    return new AppError("This email is already in use", { code: "identity_in_use", status: 409 });
  }
  if (e.code === "23505") return new AppError("That already exists", { code: "conflict", status: 409 });
  if (typeof e.code === "string" && /^(22|23)/.test(e.code)) return new AppError("Invalid input", { code: "invalid", status: 400 });
  if (logger) logger.error("db_error", { code: e.code || null, kind: e.name || "Error" });
  return new AppError("The data store is not available right now. Try again shortly.", { code: "store_unavailable", status: 503 });
}

function createDb({ connectionString, ssl, max = 5, logger, pgImpl, statementTimeoutMs = 10000 }) {
  let pool;
  function getPool() {
    if (!pool) {
      const { Pool } = pgImpl || require("pg");
      pool = new Pool({ connectionString, ssl, max, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000, statement_timeout: statementTimeoutMs });
      pool.on("error", e => { if (logger) logger.warn("db_idle_error", { code: e.code || null }); });
    }
    return pool;
  }

  /* Runs one function in its own transaction. The request id, when given, lands on every
     audit row the call writes. */
  async function rows(fn, args = [], { requestId } = {}) {
    if (!FUNCTION_NAME.test(fn)) throw new Error(`not a store function: ${fn}`);
    let client;
    try {
      client = await getPool().connect();
      await client.query("begin");
      if (requestId) await client.query("select pg_catalog.set_config('matcher.request_id', $1, true)", [String(requestId).slice(0, 80)]);
      const res = await client.query(`select * from ${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")})`, args);
      await client.query("commit");
      return res.rows;
    } catch (e) {
      if (client) { try { await client.query("rollback"); } catch { /* the connection is gone */ } }
      throw mapDbError(e, logger);
    } finally {
      if (client) client.release();
    }
  }

  /* For functions that return one value. */
  async function scalar(fn, args, opts) {
    const r = await rows(fn, args, opts);
    return r.length ? Object.values(r[0])[0] : null;
  }

  async function ping() {
    try { const c = await getPool().connect(); try { await c.query("select 1"); } finally { c.release(); } return true; }
    catch { return false; }
  }

  async function close() { if (pool) { const p = pool; pool = null; await p.end(); } }

  return { rows, scalar, ping, close };
}

module.exports = { createDb, mapDbError };
