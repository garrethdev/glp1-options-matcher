"use strict";
/* Signed, expiring tokens with no server side state: the session token a person's app keeps,
   and the challenge behind an email code. HMAC-SHA256 over a purpose and a JSON payload, so a
   token made for one purpose is never accepted for another. */
const crypto = require("crypto");

const b64 = buf => Buffer.from(buf).toString("base64url");

function createSigner({ secret, clock = () => new Date() }) {
  if (typeof secret !== "string" || secret.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  const mac = (purpose, body) => crypto.createHmac("sha256", secret).update(`${purpose}.${body}`).digest();

  function sign(purpose, payload, ttlSeconds) {
    const exp = Math.floor(clock().getTime() / 1000) + ttlSeconds;
    const body = b64(JSON.stringify({ ...payload, exp }));
    return { token: `${body}.${b64(mac(purpose, body))}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /* The payload, or null for anything forged, cut short, made for another purpose or expired. */
  function verify(purpose, token) {
    if (typeof token !== "string" || token.length > 2048) return null;
    const dot = token.indexOf(".");
    if (dot < 1 || token.indexOf(".", dot + 1) !== -1) return null;
    const body = token.slice(0, dot);
    let given;
    try { given = Buffer.from(token.slice(dot + 1), "base64url"); } catch { return null; }
    const want = mac(purpose, body);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;
    let payload;
    try { payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
    if (!payload || typeof payload !== "object" || typeof payload.exp !== "number") return null;
    if (payload.exp * 1000 <= clock().getTime()) return null;
    return payload;
  }

  /* A 6 digit code tied to one challenge token. Nothing is stored: the code is worked out
     again from the token when the person types it in. */
  function codeFor(token) {
    const n = mac("email-code", token).readUInt32BE(0) % 1000000;
    return String(n).padStart(6, "0");
  }

  function sameCode(a, b) {
    const x = Buffer.from(String(a)), y = Buffer.from(String(b));
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  }

  return { sign, verify, codeFor, sameCode };
}

module.exports = { createSigner };
