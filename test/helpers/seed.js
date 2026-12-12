"use strict";
const { createRng } = require("../../src/utils/random");

/* Every random test logs its seed. Replay a failure with TEST_SEED=<seed>. */
const SEED = process.env.TEST_SEED ? Number(process.env.TEST_SEED) : (Date.now() ^ (process.pid << 8)) >>> 0;
const CASES = Number(process.env.TEST_CASES || 400);
let announced = false;
function rngFor(name) {
  if (!announced) { console.log(`# random seed ${SEED} (replay with TEST_SEED=${SEED}), ${CASES} cases per property`); announced = true; }
  let h = SEED;
  for (const ch of name) h = (Math.imul(h ^ ch.charCodeAt(0), 2654435761)) >>> 0;
  return createRng(h);
}
function fail(name, i, input, msg) { return `${msg}\n  property: ${name}\n  seed: ${SEED} case: ${i}\n  input: ${JSON.stringify(input)}`; }

module.exports = { rngFor, CASES, SEED, fail };
