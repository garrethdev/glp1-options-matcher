"use strict";
const fs = require("fs");
const path = require("path");

/* Handoff records hold no health data: partner, offer, timestamps, optional email for a reminder,
   and the prescription ID once the user pastes it.
   File store with an in-memory fallback: if the disk write fails the process keeps working. */
function createMemoryStore() {
  const rows = new Map();
  return {
    kind: "memory",
    async get(id) { return rows.has(id) ? { ...rows.get(id) } : null; },
    async put(row) { rows.set(row.id, { ...row }); return { ...row }; },
    async list() { return [...rows.values()].map(r => ({ ...r })); }
  };
}

function createFileStore(dir, logger) {
  const file = path.join(dir, "handoffs.json");
  const mem = createMemoryStore();
  let degraded = false;
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) for (const row of JSON.parse(fs.readFileSync(file, "utf8"))) mem.put(row);
  } catch (e) { degraded = true; if (logger) logger.warn("store_load_failed", { reason: e.message }); }

  async function flush() {
    if (degraded) return;
    try {
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(await mem.list(), null, 2));
      fs.renameSync(tmp, file);
    } catch (e) { degraded = true; if (logger) logger.warn("store_write_failed_using_memory", { reason: e.message }); }
  }

  return {
    get kind() { return degraded ? "memory (file failed)" : "file"; },
    get: mem.get,
    list: mem.list,
    async put(row) { const r = await mem.put(row); await flush(); return r; }
  };
}

function createStore({ dataDir, logger } = {}) { return dataDir ? createFileStore(dataDir, logger) : createMemoryStore(); }

module.exports = { createStore, createMemoryStore, createFileStore };
