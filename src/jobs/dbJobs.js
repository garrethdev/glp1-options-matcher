"use strict";
/* Scheduled work on the health data store, run as role matcher_jobs: the one reminder email
   per handoff, and the retention purge. The purge also runs inside the database every day
   where pg_cron is on; calling it from here as well is safe and covers hosts without it. */
const { reminderEmail } = require("../handoff/reminders");

function createDbJobs({ db, mailer, catalog, baseUrl = "", logger }) {
  /* Sends what is due. A reminder is marked sent only once the mail has left through the
     webhook or been written to the outbox file. If neither worked, the run stops and the
     handoff stays due, so nothing is lost. */
  async function runReminders({ limit = 100 } = {}) {
    const due = await db.rows("jobs.due_reminders", [limit]);
    const sent = [];
    for (const h of due) {
      const partner = catalog.partnerById[h.partner];
      const msg = reminderEmail({ to: h.email, partnerName: partner ? partner.name : "the service", returnUrl: `${baseUrl}/?return=${h.handoff_id}` });
      const result = await mailer.send(msg);
      if (result.via === "memory") {
        if (logger) logger.warn("reminder_not_delivered", { handoff: h.handoff_id, reason: "no mail webhook and no outbox file" });
        break;
      }
      await db.rows("jobs.mark_reminded", [h.handoff_id, result.via]);
      sent.push(h.handoff_id);
      if (logger) logger.info("reminder_sent", { handoff: h.handoff_id, via: result.via });
    }
    return sent;
  }

  async function purge() {
    const counts = await db.scalar("jobs.purge_expired", []);
    if (logger) logger.info("purge_done", counts);
    return counts;
  }

  return { runReminders, purge };
}

module.exports = { createDbJobs };
