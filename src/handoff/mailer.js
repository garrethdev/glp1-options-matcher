"use strict";
const fs = require("fs");
const path = require("path");
const { fetchJson } = require("../utils/http");

/* Primary: POST to a webhook (an n8n workflow, for example) that sends the email.
   Fallback: append to an outbox file. Last resort: keep in memory. A send never throws. */
function createMailer({ webhookUrl, dataDir, logger, fetchImpl } = {}) {
  const memoryOutbox = [];
  const outboxFile = dataDir ? path.join(dataDir, "outbox.jsonl") : null;

  async function send(message) {
    if (webhookUrl) {
      try {
        await fetchJson(webhookUrl, { method: "POST", body: message, timeoutMs: 5000, retries: 1, fetchImpl });
        return { via: "webhook" };
      } catch (e) { if (logger) logger.warn("mail_webhook_failed", { reason: e.message }); }
    }
    if (outboxFile) {
      try {
        fs.mkdirSync(path.dirname(outboxFile), { recursive: true });
        fs.appendFileSync(outboxFile, JSON.stringify({ ...message, queuedAt: new Date().toISOString() }) + "\n");
        return { via: "outbox" };
      } catch (e) { if (logger) logger.warn("mail_outbox_failed", { reason: e.message }); }
    }
    memoryOutbox.push(message);
    return { via: "memory" };
  }

  return { send, memoryOutbox };
}

module.exports = { createMailer };
