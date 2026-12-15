"use strict";
const { ValidationError, NotFoundError } = require("../errors");
const { randomId } = require("../utils/ids");
const { partnerUrl } = require("./links");
const { normalizeRxId } = require("./rx");

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

/* The handoff lifecycle: started -> opened -> completed (prescription ID added). */
function createHandoffService({ store, catalog, mode = "mock", baseUrl = "", clock = () => new Date() }) {
  async function create(input, _ctx) {
    const { offerId, email, remindConsent } = input && typeof input === "object" ? input : {};
    const errors = [];
    const offer = typeof offerId === "string" ? catalog.offerById[offerId] : null;
    if (!offer || offer.kind === "direct") errors.push({ field: "offerId", message: "is not a partner offer" });
    if (email !== undefined && email !== "" && (typeof email !== "string" || !EMAIL.test(email))) errors.push({ field: "email", message: "is not a valid email address" });
    if (remindConsent !== undefined && typeof remindConsent !== "boolean") errors.push({ field: "remindConsent", message: "must be true or false" });
    if (errors.length) throw new ValidationError(errors);
    const row = {
      id: randomId("h"), offer: offer.id, partner: offer.partner, status: "started",
      email: email && remindConsent ? email : null, remindConsent: Boolean(email && remindConsent),
      createdAt: clock().toISOString(), openedAt: null, rxId: null, completedAt: null, remindedAt: null
    };
    await store.put(row);
    return publicView(row);
  }

  async function get(id) {
    const row = typeof id === "string" ? await store.get(id) : null;
    if (!row) throw new NotFoundError("Handoff not found");
    return row;
  }

  /* Where /go/:id redirects. Only prefill params the partner config allows pass through. */
  async function open(id, params = {}) {
    const row = await get(id);
    const partner = catalog.partnerById[row.partner];
    if (!row.openedAt) await store.put({ ...row, openedAt: clock().toISOString(), status: row.rxId ? row.status : "opened" });
    return partnerUrl(partner, { mode, baseUrl, handoffId: row.id, params });
  }

  async function addPrescription(id, rawRxId) {
    const row = await get(id);
    const partner = catalog.partnerById[row.partner];
    const rxId = normalizeRxId(rawRxId, partner);
    const done = { ...row, rxId, status: "completed", completedAt: clock().toISOString() };
    await store.put(done);
    return publicView(done);
  }

  function publicView(row) {
    const partner = catalog.partnerById[row.partner];
    return {
      id: row.id, status: row.status, partner: { id: partner.id, name: partner.name }, offer: row.offer,
      goUrl: `${baseUrl}/go/${row.id}`, returnUrl: `${baseUrl}/?return=${row.id}`,
      reminder: row.remindConsent, rxId: row.rxId, createdAt: row.createdAt, completedAt: row.completedAt
    };
  }

  return { create, get: async id => publicView(await get(id)), open, addPrescription };
}

module.exports = { createHandoffService };
