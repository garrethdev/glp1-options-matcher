"use strict";
const { AppError } = require("../errors");

/* Fetch with a hard timeout and bounded retries on network errors and 5xx. */
async function fetchJson(url, { method = "GET", body, headers, timeoutMs = 8000, retries = 2, fetchImpl = globalThis.fetch } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method,
        headers: body ? { "Content-Type": "application/json", ...headers } : headers,
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.noRetry = true; throw e; }
      return await res.json();
    } catch (e) {
      last = e;
      if (e.noRetry || attempt === retries) break;
      await new Promise(r => setTimeout(r, 250 * (attempt + 1)));
    }
  }
  throw last;
}

/* Read a JSON request body with a byte limit. Rejects with 413 or 400, never hangs. */
function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let size = 0, tooBig = false;
    const chunks = [];
    req.on("data", chunk => {
      if (tooBig) return;
      size += chunk.length;
      if (size > maxBytes) { tooBig = true; chunks.length = 0; return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooBig) return reject(new AppError("Request body too large", { code: "payload_too_large", status: 413 }));
      if (!size) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new AppError("Body is not valid JSON", { code: "bad_json", status: 400 })); }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store", ...extraHeaders });
  res.end(body);
}

module.exports = { fetchJson, readJsonBody, sendJson };
