"use strict";
/* Seeded PRNG (mulberry32) so every random test run can be replayed from its seed. */

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createRng(seed) {
  const next = mulberry32(seed);
  const rng = {
    seed,
    next,
    int(min, max) { return min + Math.floor(next() * (max - min + 1)); },
    pick(list) { return list[Math.floor(next() * list.length)]; },
    bool(p = 0.5) { return next() < p; },
    maybe(value, p = 0.5) { return next() < p ? value : undefined; },
    shuffle(list) {
      const out = list.slice();
      for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
      return out;
    },
    subset(list, p = 0.5) { return list.filter(() => next() < p); }
  };
  return rng;
}

module.exports = { createRng, mulberry32 };
