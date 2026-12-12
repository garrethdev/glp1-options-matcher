"use strict";

function asArray(v) { return v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]; }

/* Stable sort by a list of key functions. Never mutates the input. */
function sortBy(list, ...keys) {
  return list
    .map((item, i) => ({ item, i }))
    .sort((a, b) => {
      for (const key of keys) {
        const x = key(a.item), y = key(b.item);
        if (x < y) return -1;
        if (x > y) return 1;
      }
      return a.i - b.i;
    })
    .map(w => w.item);
}

function indexBy(list, key) {
  const out = Object.create(null);
  for (const item of list) out[item[key]] = item;
  return out;
}

function uniq(list) { return [...new Set(list)]; }

function groupBy(list, keyFn) {
  const out = Object.create(null);
  for (const item of list) (out[keyFn(item)] ||= []).push(item);
  return out;
}

function deepFreeze(obj) {
  if (obj && typeof obj === "object" && !Object.isFrozen(obj)) {
    Object.freeze(obj);
    for (const v of Object.values(obj)) deepFreeze(v);
  }
  return obj;
}

module.exports = { asArray, sortBy, indexBy, uniq, groupBy, deepFreeze };
