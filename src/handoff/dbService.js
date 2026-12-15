"use strict";
/* The handoff lifecycle on the health data store. Same shape as the file based service in
   service.js, with three differences that the store brings:
   - a handoff belongs to a signed in subject, and starting one needs her consent on file
   - the reminder goes to the email she verified, never to one typed into this call
   - the prescription ID is encrypted before it is saved, and is only read back to her */
const { AppError, ValidationError, NotFoundError } = require("../errors");
const { randomId } = require("../utils/ids");
const { partnerUrl, partnerPrefill } = require("./links");
const { normalizeRxId } = require("./rx");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/* Prefill fields that say something about her health. Passing one on needs share consent. */
const HEALTH_PARAMS = Object.freeze(["goal", "drug"]);

function createDbHandoffService({ db, envelope, catalog, mode = "mock", baseUrl = "" }) {
  function healthParamNames(partner) {
    const prefill = partnerPrefill(partner, mode);
    if (!prefill || !prefill.supported) return [];
    return HEALTH_PARAMS.map(ours => (prefill.params || {})[ours]).filter(Boolean);
  }

  function view(row, rxId) {
    const partner = catalog.partnerById[row.partner];
    return {
      id: row.id, status: row.status, partner: { id: row.partner, name: partner ? partner.name : row.partner }, offer: row.offer,
      goUrl: `${baseUrl}/go/${row.id}`, returnUrl: `${baseUrl}/?return=${row.id}`,
      reminder: row.remind_consent, answersShared: row.shares_health,
      hasPrescription: Boolean(row.rx_id_ciphertext), rxId: rxId || null,
      createdAt: row.created_at, completedAt: row.completed_at
    };
  }

  function ownRxId(row, subject) {
    if (!row.rx_id_ciphertext || !subject || subject !== row.subject_id) return null;
    return envelope.open(row.rx_id_ciphertext, row.rx_key_id, row.subject_id);
  }

  async function create(input, ctx = {}) {
    if (!ctx.subject) throw new AppError("Sign in first", { code: "session_required", status: 401 });
    const { offerId, email, remindConsent, shareAnswers, recommendationId } = input && typeof input === "object" ? input : {};
    const errors = [];
    const offer = typeof offerId === "string" ? catalog.offerById[offerId] : null;
    if (!offer || offer.kind === "direct") errors.push({ field: "offerId", message: "is not a partner offer" });
    if (email !== undefined && email !== "") errors.push({ field: "email", message: "is not taken here: verify the email first, then ask for the reminder" });
    if (remindConsent !== undefined && typeof remindConsent !== "boolean") errors.push({ field: "remindConsent", message: "must be true or false" });
    if (shareAnswers !== undefined && typeof shareAnswers !== "boolean") errors.push({ field: "shareAnswers", message: "must be true or false" });
    if (recommendationId !== undefined && recommendationId !== null && (typeof recommendationId !== "string" || !UUID.test(recommendationId))) errors.push({ field: "recommendationId", message: "is not a saved result id" });
    if (errors.length) throw new ValidationError(errors);
    const partner = catalog.partnerById[offer.partner];
    const sharesHealth = Boolean(shareAnswers) && healthParamNames(partner).length > 0;
    const rows = await db.rows("api.create_handoff",
      [randomId("h"), ctx.subject, offer.id, offer.partner, recommendationId || null, Boolean(remindConsent), sharesHealth], ctx);
    return view(rows[0]);
  }

  async function row(id, ctx) {
    const rows = typeof id === "string" ? await db.rows("api.get_handoff", [id], ctx) : [];
    if (!rows.length) throw new NotFoundError("Handoff not found");
    return rows[0];
  }

  /* Anyone holding the id (the link in the reminder email) sees where it stands. The
     prescription ID itself is only shown to the signed in person it belongs to. */
  async function get(id, ctx = {}) {
    const r = await row(id, ctx);
    return view(r, ownRxId(r, ctx.subject));
  }

  async function list(ctx = {}) {
    const rows = await db.rows("api.list_handoffs", [ctx.subject], ctx);
    return rows.map(r => view(r, ownRxId(r, ctx.subject)));
  }

  /* Where /go/:id redirects. Health answers ride along only when she agreed to share them
     with this partner at the start of the handoff. */
  async function open(id, params = {}, ctx = {}) {
    const rows = typeof id === "string" ? await db.rows("api.mark_handoff_opened", [id], ctx) : [];
    if (!rows.length) throw new NotFoundError("Handoff not found");
    const r = rows[0];
    const partner = catalog.partnerById[r.partner];
    if (!partner) throw new NotFoundError("Handoff not found");
    const passed = { ...params };
    if (!r.shares_health) for (const name of healthParamNames(partner)) delete passed[name];
    return partnerUrl(partner, { mode, baseUrl, handoffId: r.id, params: passed });
  }

  async function addPrescription(id, rawRxId, ctx = {}) {
    const r = await row(id, ctx);
    const partner = catalog.partnerById[r.partner];
    if (!partner) throw new NotFoundError("Handoff not found");
    const rxId = normalizeRxId(rawRxId, partner);
    const sealed = envelope.seal(rxId, r.subject_id);
    const done = await db.rows("api.add_prescription", [id, sealed.ciphertext, sealed.keyId], ctx);
    return view(done[0], rxId); // she just typed it, so it is hers to see
  }

  return { create, get, list, open, addPrescription };
}

module.exports = { createDbHandoffService, HEALTH_PARAMS };
