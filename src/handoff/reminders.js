"use strict";
const { assertCleanCopy } = require("../utils/copy");

function reminderEmail({ to, partnerName, returnUrl }) {
  const subject = `Your ${partnerName} sign up: add your prescription ID`;
  const text = [
    "Hi,",
    "",
    `You started signing up with ${partnerName} through us. Once ${partnerName} emails you a prescription or order ID, add it here so we can keep track of your refills and prices:`,
    returnUrl,
    "",
    "If you did not finish, you can pick up where you left off from the same link.",
    "",
    "You are getting this one reminder because you asked for it. We will not email you about this again."
  ].join("\n");
  assertCleanCopy(subject, "reminder subject");
  assertCleanCopy(text, "reminder body");
  return { to, subject, text };
}

/* Sends one reminder per handoff: only with consent, only when no prescription ID came back,
   only after the wait has passed. Returns the ids reminded. */
async function runReminders({ store, mailer, catalog, now = new Date(), afterHours = 24, baseUrl = "", logger }) {
  const cutoff = now.getTime() - afterHours * 3600 * 1000;
  const sent = [];
  for (const h of await store.list()) {
    if (!h.email || !h.remindConsent || h.rxId || h.remindedAt) continue;
    if (Date.parse(h.createdAt) > cutoff) continue;
    const partner = catalog.partnerById[h.partner];
    const msg = reminderEmail({ to: h.email, partnerName: partner ? partner.name : "the service", returnUrl: `${baseUrl}/?return=${h.id}` });
    const result = await mailer.send(msg);
    await store.put({ ...h, remindedAt: now.toISOString(), remindedVia: result.via });
    sent.push(h.id);
    if (logger) logger.info("reminder_sent", { handoff: h.id, via: result.via });
  }
  return sent;
}

module.exports = { runReminders, reminderEmail };
