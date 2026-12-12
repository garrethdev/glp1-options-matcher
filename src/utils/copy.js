"use strict";
/* House style for anything a user reads: no ampersands, no em dashes, no en dashes. */

const BANNED = [
  { re: /&(?![a-z]+;|#\d+;)/i, name: "ampersand" },
  { re: /—/, name: "em dash" },
  { re: /–/, name: "en dash" }
];

function copyProblems(text) {
  return BANNED.filter(b => b.re.test(String(text))).map(b => b.name);
}

function assertCleanCopy(text, where = "copy") {
  const problems = copyProblems(text);
  if (problems.length) throw new Error(`${where} contains ${problems.join(", ")}: ${String(text).slice(0, 80)}`);
  return text;
}

module.exports = { copyProblems, assertCleanCopy };
