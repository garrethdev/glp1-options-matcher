"use strict";
/* Everything the app does with a person's stored data: sessions, consent, the saved answers,
   email sign in, and the privacy rights. Every call goes through the database functions in
   schema api; this file adds validation, encryption and the mail for the email code. */
const crypto = require("crypto");
const { AppError, ValidationError } = require("../errors");
const { assertCleanCopy } = require("../utils/copy");
const { eligiblePartners } = require("../engine/partners");

const CONSENT_KINDS = Object.freeze(["collect_health", "share_health", "reminder_email", "marketing_email"]);
const SURFACES = Object.freeze(["web", "ios", "android"]);
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;
const VERSION = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const INTAKE_SCHEMA_VERSION = 1;
const MAX_CODE_TRIES = 5;

function codeEmail({ to, code, minutes }) {
  const subject = "Your sign in code";
  const text = [
    "Hi,",
    "",
    `Your code is ${code}. It works for ${minutes} minutes.`,
    "",
    "Type it into the app to save your answers to this email address.",
    "",
    "If you did not ask for this, you can ignore this email. Nothing changes without the code."
  ].join("\n");
  assertCleanCopy(subject, "code email subject");
  assertCleanCopy(text, "code email body");
  return { to, subject, text };
}

function createHealthService({ db, envelope, signer, mailer, catalog, cfg, engineVersion = "0.0.0", clock = () => new Date(), logger }) {
  const tries = new Map(); // challenge nonce -> wrong codes so far

  function surfaceOf(v, errors) {
    if (v === undefined || v === null || v === "") return "web";
    if (!SURFACES.includes(v)) errors.push({ field: "surface", message: `must be one of ${SURFACES.join(", ")}` });
    return v;
  }

  function newSessionFor(subject) {
    const s = signer.sign("session", { sub: subject }, Math.round(cfg.sessionTtlHours * 3600));
    return { token: s.token, expiresAt: s.expiresAt };
  }

  /* A new person. No name, no email: just a random id the app keeps inside a signed token. */
  async function startSession(ctx = {}) {
    const subject = await db.scalar("api.create_subject", [], ctx);
    return newSessionFor(subject);
  }

  function subjectFromToken(token) {
    const p = signer.verify("session", token);
    return p && typeof p.sub === "string" ? p.sub : null;
  }

  async function consentStatus(subject, ctx = {}) {
    const s = await db.scalar("api.consent_status", [subject], ctx);
    return {
      policies: s.policies,
      active: s.active.map(a => ({ kind: a.kind, recipient: a.recipient, policyVersion: a.policy_version, since: a.since })),
      hasEmail: s.has_email
    };
  }

  function checkConsentInput(input, needVersion) {
    const { kind, policyVersion, recipient } = input && typeof input === "object" ? input : {};
    const errors = [];
    if (!CONSENT_KINDS.includes(kind)) errors.push({ field: "kind", message: `must be one of ${CONSENT_KINDS.join(", ")}` });
    if (needVersion && (typeof policyVersion !== "string" || !VERSION.test(policyVersion))) errors.push({ field: "policyVersion", message: "must name the policy version that was shown" });
    if (kind === "share_health") {
      // A yes can only name a partner we list today. A no can name any partner we know, so
      // consent given to one that has since been dropped can still be taken back.
      const known = typeof recipient === "string" && (needVersion ? eligiblePartners(catalog, cfg).includes(recipient) : Boolean(catalog.partnerById[recipient]));
      if (!known) errors.push({ field: "recipient", message: "must be the id of a listed partner" });
    } else if (recipient !== undefined && recipient !== null && recipient !== "") {
      errors.push({ field: "recipient", message: "is only for share_health" });
    }
    const surface = surfaceOf(input && input.surface, errors);
    if (errors.length) throw new ValidationError(errors);
    return { kind, policyVersion, recipient: kind === "share_health" ? recipient : null, surface };
  }

  async function grantConsent(subject, input, ctx = {}) {
    const c = checkConsentInput(input, true);
    await db.scalar("api.record_consent", [subject, c.kind, c.policyVersion, c.recipient, c.surface, "{}"], ctx);
    return consentStatus(subject, ctx);
  }

  /* Taking back collect_health deletes the answers, results and handoffs we hold. */
  async function withdrawConsent(subject, input, ctx = {}) {
    const c = checkConsentInput(input, false);
    const effects = await db.scalar("api.withdraw_consent", [subject, c.kind, c.recipient, c.surface], ctx);
    return {
      deleted: { answers: effects.intakes_deleted, results: effects.recommendations_deleted, handoffs: effects.handoffs_deleted },
      remindersSwitchedOff: effects.reminders_switched_off,
      consent: await consentStatus(subject, ctx)
    };
  }

  /* Saves what she answered and what she was shown, both encrypted before they leave the app.
     Needs consent to collect; the database refuses without it. */
  async function saveMatch(subject, answers, result, ctx = {}) {
    const a = envelope.seal({ answers }, subject);
    const intakeId = await db.scalar("api.save_intake", [subject, a.ciphertext, a.keyId, INTAKE_SCHEMA_VERSION], ctx);
    const top = result.recommendation || null;
    const detail = envelope.seal({
      asOf: result.asOf, status: result.status,
      options: (result.options || []).map(o => ({ offer: o.offer.id, partner: o.partner.id, route: o.price.route, firstMonthUsd: o.price.firstMonthUsd, monthlyUsd: o.price.monthlyUsd, yearCostUsd: o.price.yearCostUsd }))
    }, subject);
    const recommendationId = await db.scalar("api.save_recommendation",
      [subject, engineVersion, top ? top.offer.id : null, top ? top.partner.id : null, intakeId, detail.ciphertext, detail.keyId], ctx);
    return { intakeId, recommendationId };
  }

  async function savedAnswers(subject, ctx = {}) {
    const rows = await db.rows("api.get_intake", [subject], ctx);
    if (!rows.length) return null;
    const value = envelope.open(rows[0].answers_ciphertext, rows[0].key_id, subject);
    return { answers: value.answers, savedAt: rows[0].created_at, expiresAt: rows[0].expires_at };
  }

  /* ---------- email: prove she owns it, then tie it to her answers or pick up where she left off ---------- */

  async function startEmail(subject, input, ctx = {}) {
    const email = input && typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    if (!EMAIL.test(email)) throw new ValidationError([{ field: "email", message: "is not a valid email address" }]);
    const minutes = cfg.emailCodeTtlMinutes;
    const challenge = signer.sign("email", { sub: subject, email, n: crypto.randomBytes(9).toString("base64url") }, minutes * 60);
    const sent = await mailer.send(codeEmail({ to: email, code: signer.codeFor(challenge.token), minutes }));
    if (logger) logger.info("email_code_sent", { via: sent.via });
    return { challenge: challenge.token, expiresAt: challenge.expiresAt };
  }

  async function verifyEmail(subject, input, ctx = {}) {
    const { challenge, code } = input && typeof input === "object" ? input : {};
    const p = signer.verify("email", challenge);
    const wrong = () => new AppError("That code is not right or has run out. Ask for a new one.", { code: "bad_code", status: 400 });
    if (!p || p.sub !== subject || typeof code !== "string") throw wrong();
    const used = tries.get(p.n) || 0;
    if (used >= MAX_CODE_TRIES) throw new AppError("Too many wrong codes. Ask for a new one.", { code: "too_many_tries", status: 429 });
    if (!signer.sameCode(code.trim(), signer.codeFor(challenge))) {
      tries.set(p.n, used + 1);
      if (tries.size > 20000) tries.clear();
      throw wrong();
    }
    tries.set(p.n, MAX_CODE_TRIES); // a code works once
    const existing = await db.scalar("api.find_subject", [p.email, null], ctx);
    if (existing && existing !== subject) return { status: "resumed", session: newSessionFor(existing) };
    await db.scalar("api.attach_identity", [subject, p.email, null], ctx);
    return { status: "attached", session: null };
  }

  /* ---------- privacy rights, self service ---------- */

  function openField(base64, keyId, subject) {
    if (!base64 || !keyId) return null;
    try { return envelope.open(Buffer.from(base64, "base64"), keyId, subject); }
    catch { return { unreadable: true }; }
  }

  /* A copy of everything we hold for her, decrypted, and a record that she asked. */
  async function exportAll(subject, ctx = {}) {
    const request = await db.scalar("api.open_privacy_request", ["access", subject], ctx);
    const raw = await db.scalar("api.export_subject", [subject], ctx);
    const out = {
      exportedAt: raw.exported_at,
      email: raw.identity ? raw.identity.email : null,
      answers: raw.intakes.map(i => ({ savedAt: i.created_at, expiresAt: i.expires_at, ...(openField(i.answers_ciphertext_base64, i.key_id, subject) || {}) })),
      results: raw.recommendations.map(r => ({ savedAt: r.created_at, expiresAt: r.expires_at, offer: r.offer, partner: r.partner, engineVersion: r.engine_version, detail: openField(r.detail_ciphertext_base64, r.key_id, subject) })),
      handoffs: raw.handoffs.map(h => ({ id: h.id, offer: h.offer, partner: h.partner, status: h.status, answersShared: h.shares_health, reminder: h.remind_consent,
        prescriptionId: openField(h.rx_id_ciphertext_base64, h.rx_key_id, subject), createdAt: h.created_at, openedAt: h.opened_at, completedAt: h.completed_at, remindedAt: h.reminded_at, expiresAt: h.expires_at })),
      consent: raw.consent_events.map(e => ({ kind: e.kind, action: e.action, recipient: e.recipient, policyVersion: e.policy_version, surface: e.surface, at: e.created_at }))
    };
    await db.rows("api.close_privacy_request", [request, "done", "self_service"], ctx);
    return out;
  }

  /* Deletes her answers, results, handoffs and email. The consent and audit trails stay,
     pointing at an id that no longer leads to anyone. */
  async function erase(subject, ctx = {}) {
    const request = await db.scalar("api.open_privacy_request", ["delete", subject], ctx);
    const counts = await db.scalar("api.erase_subject", [subject, "user_request"], ctx);
    await db.rows("api.close_privacy_request", [request, "done", "self_service"], ctx);
    return { erased: true, deleted: { answers: counts.intakes, results: counts.recommendations, handoffs: counts.handoffs, email: counts.persons > 0 } };
  }

  return { startSession, subjectFromToken, consentStatus, grantConsent, withdrawConsent, saveMatch, savedAnswers, startEmail, verifyEmail, exportAll, erase };
}

module.exports = { createHealthService, codeEmail, CONSENT_KINDS, SURFACES };
