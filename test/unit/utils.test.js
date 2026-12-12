"use strict";
/* Utility tests: dates, money rounding and formatting, stable sort, seeded random, copy checks and ids. */
const test = require("node:test");
const assert = require("node:assert/strict");
const { isIsoDate, inRange, addDays, daysBetween, yearOf } = require("../../src/utils/dates");
const { round2, formatUsd, sum } = require("../../src/utils/money");
const { sortBy, indexBy, asArray, deepFreeze } = require("../../src/utils/collections");
const { createRng } = require("../../src/utils/random");
const { copyProblems } = require("../../src/utils/copy");
const { randomId, slug } = require("../../src/utils/ids");

test("dates", () => {
  assert.equal(isIsoDate("2026-02-29"), false);
  assert.equal(isIsoDate("2028-02-29"), true);
  assert.equal(isIsoDate("2026-1-01"), false);
  assert.equal(inRange("2026-12-31", "2026-01-01", "2026-12-31"), true);
  assert.equal(inRange("2027-01-01", undefined, "2026-12-31"), false);
  assert.equal(inRange("2020-01-01"), true);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(daysBetween("2026-12-01", "2026-12-31"), 30);
  assert.equal(yearOf("2027-06-30"), 2027);
});

test("money", () => {
  assert.equal(round2(0.1 + 0.2), 0.3);
  assert.equal(sum([1.005, 2, null]), 3.01);
  assert.equal(formatUsd(1752), "$1,752");
  assert.equal(formatUsd(24.5), "$24.50");
  assert.equal(formatUsd(null), "Not published");
});

test("collections", () => {
  const rows = [{ id: "b", n: 1 }, { id: "a", n: 1 }, { id: "c", n: 0 }];
  assert.deepEqual(sortBy(rows, r => r.n, r => r.id).map(r => r.id), ["c", "a", "b"]);
  assert.deepEqual(rows.map(r => r.id), ["b", "a", "c"], "sortBy must not mutate");
  assert.equal(indexBy(rows, "id").a.n, 1);
  assert.deepEqual(asArray(undefined), []);
  assert.deepEqual(asArray("x"), ["x"]);
  const f = deepFreeze({ a: { b: [1] } });
  assert.throws(() => { "use strict"; f.a.b.push(2); });
});

test("seeded rng replays exactly", () => {
  const a = createRng(42), b = createRng(42);
  const xs = Array.from({ length: 20 }, () => a.int(0, 1000));
  const ys = Array.from({ length: 20 }, () => b.int(0, 1000));
  assert.deepEqual(xs, ys);
  assert.deepEqual(createRng(7).shuffle([1, 2, 3, 4, 5]).sort(), [1, 2, 3, 4, 5]);
});

test("copy guard catches ampersands and dashes but not entities", () => {
  assert.deepEqual(copyProblems("Fees & taxes"), ["ampersand"]);
  assert.deepEqual(copyProblems("one — two"), ["em dash"]);
  assert.deepEqual(copyProblems("Tom &amp; Jerry"), []);
  assert.deepEqual(copyProblems("plain words, no problem"), []);
});

test("ids", () => {
  const ids = new Set(Array.from({ length: 500 }, () => randomId("h")));
  assert.equal(ids.size, 500);
  for (const id of ids) assert.match(id, /^h_[A-Z2-9]{16}$/);
  assert.equal(slug("Blue Cross, ND!"), "blue-cross-nd");
});
