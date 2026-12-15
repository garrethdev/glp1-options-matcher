"use strict";
/* Field encryption for the health data store. Envelope v1, the shape the tables check:

     byte 0        version, always 0x01
     bytes 1..12   nonce, random for every value
     bytes 13..n   AES-256-GCM ciphertext of the UTF-8 JSON value
     last 16       GCM tag

   The subject id is the additional authenticated data, so a row copied to another subject
   fails to decrypt. The key lives in the app's secrets and never reaches the database. */
const crypto = require("crypto");
const { AppError } = require("../errors");

const VERSION = 0x01;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_ID = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/* 32 bytes, written as 64 hex characters or as base64. */
function parseKey(raw, label = "key") {
  const s = String(raw || "").trim();
  const buf = /^[0-9a-fA-F]{64}$/.test(s) ? Buffer.from(s, "hex") : Buffer.from(s, "base64");
  if (buf.length !== 32) throw new Error(`${label} must be 32 bytes, written as 64 hex characters or as base64`);
  return buf;
}

/* "k0:<key>,k00:<key>" to { k0: Buffer, k00: Buffer }. Old keys only decrypt. */
function parseOldKeys(raw) {
  const out = {};
  for (const part of String(raw || "").split(",").map(s => s.trim()).filter(Boolean)) {
    const at = part.indexOf(":");
    const id = at > 0 ? part.slice(0, at) : "";
    if (!KEY_ID.test(id)) throw new Error("HEALTH_DATA_OLD_KEYS entries look like id:key, with a lower case id");
    out[id] = parseKey(part.slice(at + 1), `old key ${id}`);
  }
  return out;
}

function decryptFailed() {
  return new AppError("A stored value could not be read", { code: "decrypt_failed", status: 500 });
}

function createEnvelope({ keyId, key, oldKeys = {} }) {
  if (!KEY_ID.test(String(keyId || ""))) throw new Error("HEALTH_DATA_KEY_ID must be a short lower case id, for example k1");
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("the health data key must be 32 bytes");
  const keys = { ...oldKeys, [keyId]: key };
  const aad = subjectId => Buffer.from(String(subjectId).toLowerCase(), "utf8");

  function seal(value, subjectId) {
    if (!subjectId) throw new Error("a subject id is needed to encrypt");
    const nonce = crypto.randomBytes(NONCE_BYTES);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(aad(subjectId));
    const body = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(value), "utf8")), cipher.final()]);
    return { ciphertext: Buffer.concat([Buffer.from([VERSION]), nonce, body, cipher.getAuthTag()]), keyId };
  }

  function open(ciphertext, withKeyId, subjectId) {
    const buf = Buffer.isBuffer(ciphertext) ? ciphertext : Buffer.from(ciphertext || "", "base64");
    const k = keys[withKeyId];
    if (!k || buf.length < 1 + NONCE_BYTES + TAG_BYTES || buf[0] !== VERSION || !subjectId) throw decryptFailed();
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", k, buf.subarray(1, 1 + NONCE_BYTES));
      decipher.setAAD(aad(subjectId));
      decipher.setAuthTag(buf.subarray(buf.length - TAG_BYTES));
      const plain = Buffer.concat([decipher.update(buf.subarray(1 + NONCE_BYTES, buf.length - TAG_BYTES)), decipher.final()]);
      return JSON.parse(plain.toString("utf8"));
    } catch { throw decryptFailed(); }
  }

  return { keyId, seal, open, knownKeyIds: () => Object.keys(keys).sort() };
}

module.exports = { createEnvelope, parseKey, parseOldKeys, VERSION };
