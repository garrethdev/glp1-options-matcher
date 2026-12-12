"use strict";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/* Random id for handoffs. Uses crypto when available (Node, browsers), Math.random otherwise. */
function randomId(prefix = "h", length = 16) {
  const bytes = new Uint8Array(length);
  const c = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  let out = "";
  for (const b of bytes) out += ALPHABET[b % ALPHABET.length];
  return `${prefix}_${out}`;
}

function slug(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

module.exports = { randomId, slug };
