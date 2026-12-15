#!/usr/bin/env node
"use strict";
/* Plants one bug at a time in a copy of the code and checks the test suite fails on each.
   A mutant that survives means a gap in the tests. */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const MUTANTS = [
  ["src/engine/scope.js", "if (s > bs ||", "if (s < bs ||", "least specific rule wins"],
  ["src/engine/scope.js", "r.verified > best.verified", "r.verified < best.verified", "oldest rule wins ties"],
  ["src/engine/scope.js", "if (!inRange(date, rule.from, rule.to)) return false;", "", "rule dates ignored"],
  ["src/utils/dates.js", "if (to && date > to) return false;", "if (to && date >= to) return false;", "end date exclusive"],
  ["src/engine/partners.js", "if (!(payoutUsd > cfg.minPayoutUsd))", "if (!(payoutUsd >= cfg.minPayoutUsd))", "payout floor inclusive"],
  ["src/engine/partners.js", "if (partner.warningLetter.status === \"letter\") return { ok: false, reason: REASONS.WARNING_LETTER };", "", "warning letters ignored"],
  ["src/engine/partners.js", "partner.warningLetter.status === \"not_checked\" && !cfg.allowUncheckedWarning", "false", "unchecked partners always allowed"],
  ["src/engine/partners.js", "cfg.payoutBasis === \"low\" ? partner.payout.lowUsd : partner.payout.highUsd", "partner.payout.highUsd", "payout basis ignored"],
  ["src/engine/offers.js", "if (product.type === \"compounded\" && !profile.compounded)", "if (false)", "compounded without consent"],
  ["src/engine/offers.js", "price.monthlyUsd > profile.budgetUsd", "price.firstMonthUsd > profile.budgetUsd", "budget checks month one"],
  ["src/engine/offers.js", "if (offer.commitMonths > 1 && !profile.prepayOk)", "if (false)", "prepay ignored"],
  ["src/engine/offers.js", "partner.acceptedPayers.includes(profile.payer) && ", "", "plan route without partner acceptance"],
  ["src/engine/offers.js", "c => c.price.yearCostUsd,", "c => -c.price.yearCostUsd,", "most expensive first"],
  ["src/engine/offers.js", "if (partner.statesExcluded.includes(profile.state))", "if (false)", "excluded states ignored"],
  ["src/engine/pricing.js", "drugMonthly + offer.feeMonthlyUsd", "drugMonthly", "membership dropped"],
  ["src/engine/pricing.js", "cfg.planCopayEstimateUsd : copayUsd", "0 : copayUsd", "copay estimate zero"],
  ["src/engine/recommend.js", "if (profile.pregnant || profile.thyroidCancerHistory ||", "if (profile.pregnant ||", "thyroid history ignored"],
  ["src/engine/recommend.js", " || profile.pancreatitisHistory || profile.eatingDisorderHistory)", " || profile.eatingDisorderHistory)", "pancreatitis ignored"],
  ["src/engine/recommend.js", " || profile.pancreatitisHistory || profile.eatingDisorderHistory)", " || profile.pancreatitisHistory)", "eating disorder ignored"],
  ["src/engine/recommend.js", "eligible.slice(0, MAX_OPTIONS)", "eligible.slice(1, MAX_OPTIONS + 1)", "cards skip the pick"],
  ["src/profile/checkin.js", "pregnant_or_nursing: \"pregnant\"", "pregnant_or_nursing: \"prepayOk\"", "pregnancy chip mapped to the wrong field"],
  ["src/profile/checkin.js", "under_150: 150,", "under_150: 300,", "lowest budget band widened"],
  ["src/profile/checkin.js", "if (!has(input, \"coverage\")) out.payer = \"none\";", "if (!has(input, \"coverage\")) out.payer = \"medicare\";", "missing coverage treated as Medicare"],
  ["src/engine/recommend.js", "profile.age < 18", "profile.age < 16", "age gate lowered"],
  ["src/profile/bmi.js", "if (bmi >= 27) return", "if (bmi > 27) return", "BMI 27 edge"],
  ["src/profile/bmi.js", "weightLb * 703", "weightLb * 703.5", "BMI formula"],
  ["src/engine/coverage.js", "if (profile.payer === \"none\")", "if (false)", "uninsured treated as insured"],
  ["src/data/rules.js", "state: \"PA\", goal: \"weight\" }, effect: \"block\", from: \"2026-01-01\"", "state: \"PA\", goal: \"weight\" }, effect: \"block\", from: \"2027-01-01\"", "Pennsylvania date"],
  ["src/data/rules.js", "copayUsd: 50, to: \"2027-12-31\"", "copayUsd: 50, to: \"2026-12-31\"", "Bridge end date"],
  ["src/providers/marketplace/client.js", "if (t.covered === t.total) tally[p] = \"all\";", "if (t.covered > 0) tally[p] = \"all\";", "mixed coverage counted as covered"],
  ["src/providers/marketplace/snapshot.js", "if (!c || c.state !== profile.state)", "if (!c)", "zip state mismatch"],
  ["src/handoff/answers.js", "if (!get) continue;", "if (!get) { out[theirs] = String(profile[ours]); continue; }", "prefill leaks other fields"],
  ["src/handoff/rx.js", "if (!value || !re.test(value))", "if (!value)", "rx id not checked"],
  ["src/handoff/reminders.js", "if (!h.email || !h.remindConsent || h.rxId || h.remindedAt) continue;", "if (!h.email || h.rxId) continue;", "reminders without consent, repeated"],
  ["src/handoff/service.js", "email: email && remindConsent ? email : null", "email: email || null", "email kept without consent"],
  ["src/server/static.js", "if (!file.startsWith(base + path.sep)) return false;", "", "path traversal"],
  ["src/utils/http.js", "if (size > maxBytes) { tooBig = true; chunks.length = 0; return; }", "", "no body limit"],
  ["src/server/app.js", "if (req.method === \"POST\" && (body === null ||", "if (false && (body === null ||", "non-object bodies reach handlers"],
  ["src/engine/cheaper.js", "else if (Number(key) < recMonthly)", "else if (Number(key) > recMonthly)", "cheaper option comparison flipped"],
  ["src/security/envelope.js", "const aad = subjectId => Buffer.from(String(subjectId).toLowerCase(), \"utf8\");", "const aad = () => Buffer.from(\"x\", \"utf8\");", "ciphertext not bound to its subject"],
  ["src/security/tokens.js", "const want = mac(purpose, body);", "const want = mac(\"session\", body);", "a session token passes as an email challenge"],
  ["src/security/tokens.js", "if (payload.exp * 1000 <= clock().getTime()) return null;", "", "tokens never expire"],
  ["src/security/ratelimit.js", "if (entry.count <= limit) return", "if (entry.count <= limit + 1) return", "rate limit lets one more through"],
  ["src/server/app.js", "if (!allowedOrigins.has(origin)) return \"refused\";", "", "any origin may call the API from a browser"],
  ["src/server/app.js", "if (cfg.trustProxy) {", "if (true) {", "forwarded address trusted without a proxy"],
  ["src/server/app.js", "list[list.length - cfg.trustedProxyHops] : list[0]", "list[0] : list[0]", "proxy hop count ignored, so a forged address is trusted"],
  ["src/handoff/dbService.js", "if (!row.rx_id_ciphertext || !subject || subject !== row.subject_id) return null;", "if (!row.rx_id_ciphertext) return null;", "prescription ID shown to anyone with the handoff id"],
  ["src/handoff/dbService.js", "if (!r.shares_health) for (const name of healthParamNames(partner)) delete passed[name];", "", "health answers passed on without consent to share"],
  ["src/health/service.js", "if (!p || p.sub !== subject || typeof code !== \"string\") throw wrong();", "if (!p || typeof code !== \"string\") throw wrong();", "an email code works from another session"],
  ["src/health/service.js", "if (used >= MAX_CODE_TRIES) throw", "if (false) throw", "unlimited tries at an email code"],
  ["src/jobs/dbJobs.js", "if (result.via === \"memory\") {", "if (false) {", "reminder marked sent when the mail went nowhere"]
];


/* Lists the test files itself: Node 20's --test does not expand globs. */
function testFiles(dir) {
  return ["unit", "integration", "property"].flatMap(sub =>
    fs.readdirSync(path.join(dir, "test", sub)).filter(f => f.endsWith(".test.js")).sort().map(f => path.join("test", sub, f)));
}
function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (["node_modules", ".git", "data"].includes(e.name) && src === ROOT) continue;
    const a = path.join(src, e.name), b = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(a, b); else fs.copyFileSync(a, b);
  }
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "glp1-mut-"));
copyTree(ROOT, work);
fs.symlinkSync(path.join(ROOT, "node_modules"), path.join(work, "node_modules"));
let survived = 0;
for (const [file, from, to, name] of MUTANTS) {
  const f = path.join(work, file);
  const original = fs.readFileSync(f, "utf8");
  if (!original.includes(from)) { console.log(`?? ${name}: pattern not found in ${file}`); survived++; continue; }
  fs.writeFileSync(f, original.replace(from, to));
  const r = spawnSync(process.execPath, ["--test", ...testFiles(work)], { cwd: work, env: { ...process.env, TEST_CASES: "150", TEST_SEED: "7" }, encoding: "utf8" });
  fs.writeFileSync(f, original);
  const caught = r.status !== 0;
  if (!caught) survived++;
  console.log(`${caught ? "caught  " : "SURVIVED"} ${name}`);
}
fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${MUTANTS.length - survived} of ${MUTANTS.length} planted bugs caught.`);
process.exitCode = survived ? 1 : 0;
