#!/usr/bin/env node
"use strict";
/* Runs the sample users (or one profile from --profile '{...}') and prints a table.
   Flags: --json  machine readable   --live  use MARKETPLACE_API_KEY for the live CMS API
          --profile '<json>'  match one profile */
const { createMatcher } = require("../src/matcher");
const { createMarketplaceProvider } = require("../src/providers/marketplace/provider");
const { defaultCatalog } = require("../src/data");
const { USERS, AS_OF } = require("../fixtures/users");
const { formatUsd } = require("../src/utils/money");

const args = process.argv.slice(2);
const flag = f => args.includes(f);
const value = f => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };

function check(expect, r) {
  const fails = [];
  const rec = r.recommendation;
  if (expect.status !== r.status) fails.push(`status ${r.status}`);
  if (expect.offer && (!rec || rec.offer.id !== expect.offer)) fails.push(`offer ${rec ? rec.offer.id : "none"}`);
  if (rec && expect.route && rec.price.route !== expect.route) fails.push(`route ${rec.price.route}`);
  if (rec && expect.monthly !== undefined && rec.price.monthlyUsd !== expect.monthly) fails.push(`monthly ${rec.price.monthlyUsd}`);
  if (rec && expect.first !== undefined && rec.price.firstMonthUsd !== expect.first) fails.push(`first ${rec.price.firstMonthUsd}`);
  if (rec && "upfront" in expect && rec.price.upfrontFeeUsd !== expect.upfront) fails.push(`upfront ${rec.price.upfrontFeeUsd}`);
  if (rec && expect.billedUpfront !== undefined && rec.price.billedUpfrontUsd !== expect.billedUpfront) fails.push(`billed ${rec.price.billedUpfrontUsd}`);
  if (rec && expect.coverageStatus && rec.coverage.status !== expect.coverageStatus) fails.push(`coverage ${rec.coverage.status}`);
  if (rec && expect.coverageRule && rec.coverage.ruleId !== expect.coverageRule) fails.push(`rule ${rec.coverage.ruleId}`);
  if (expect.coverageSource && r.coverageSource !== expect.coverageSource) fails.push(`source ${r.coverageSource}`);
  if (expect.qualify && (!r.qualify || r.qualify.band !== expect.qualify)) fails.push(`qualify ${r.qualify && r.qualify.band}`);
  if (expect.cheaperIncludes && !(r.cheaperOptions || []).some(l => l.includes(expect.cheaperIncludes))) fails.push("cheaper option missing");
  if (expect.noteIncludes && !(rec && rec.notes.some(n => n.includes(expect.noteIncludes)))) fails.push("note missing");
  if (expect.messageIncludes && !(r.message || "").includes(expect.messageIncludes)) fails.push("message missing");
  return fails;
}

async function runUsers({ live = false, env = process.env } = {}) {
  const catalog = defaultCatalog();
  const provider = createMarketplaceProvider({ apiKey: live ? env.MARKETPLACE_API_KEY : "", live, catalog });
  const rows = [];
  for (const u of USERS) {
    const matcher = createMatcher({ catalog, providers: [provider], cfg: u.cfg || {} });
    const r = await matcher.match({ date: AS_OF, ...u.profile });
    rows.push({ user: u, result: r, fails: check(u.expect, r) });
  }
  return rows;
}

function line(row) {
  const r = row.result, rec = r.recommendation;
  const what = rec ? `${rec.partner.name}: ${rec.drug.brand}` : r.status;
  const route = rec ? rec.price.route : "";
  const monthly = rec ? formatUsd(rec.price.monthlyUsd) : "";
  const upfront = rec ? formatUsd(rec.price.upfrontFeeUsd) : "";
  return `| ${row.user.name} | ${row.user.note} | ${what} | ${route} | ${monthly} | ${upfront} | ${row.fails.length ? "FAIL: " + row.fails.join(", ") : "pass"} |`;
}

async function main() {
  if (value("--profile")) {
    const matcher = createMatcher({ providers: [createMarketplaceProvider({ apiKey: flag("--live") ? process.env.MARKETPLACE_API_KEY : "", live: flag("--live"), catalog: defaultCatalog() })] });
    console.log(JSON.stringify(await matcher.match(JSON.parse(value("--profile"))), null, 2));
    return;
  }
  const rows = await runUsers({ live: flag("--live") });
  if (flag("--json")) console.log(JSON.stringify(rows.map(r => ({ name: r.user.name, status: r.result.status, recommendation: r.result.recommendation, fails: r.fails })), null, 2));
  else {
    console.log("| User | Situation | Recommendation | Route | Monthly | Upfront fee | Check |");
    console.log("|---|---|---|---|---|---|---|");
    rows.forEach(r => console.log(line(r)));
    const failed = rows.filter(r => r.fails.length).length;
    console.log(`\n${rows.length - failed} of ${rows.length} users match their hand-checked answer (as of ${AS_OF}).`);
  }
  if (rows.some(r => r.fails.length)) process.exitCode = 1;
}

if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
module.exports = { runUsers, check };
