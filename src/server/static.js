"use strict";
const fs = require("fs");
const path = require("path");

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

/* Serves files from one directory only. Anything that resolves outside it is a 404. */
function createStatic(root) {
  const base = path.resolve(root);
  return function serve(urlPath, res) {
    let rel;
    try { rel = decodeURIComponent(urlPath === "/" ? "/index.html" : urlPath); } catch { return false; }
    if (rel.includes("\0")) return false;
    const file = path.resolve(base, "." + rel);
    if (!file.startsWith(base + path.sep)) return false;
    let stat;
    try { stat = fs.statSync(file); } catch { return false; }
    if (!stat.isFile()) return false;
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Content-Length": stat.size, "Cache-Control": "no-cache" });
    fs.createReadStream(file).pipe(res);
    return true;
  };
}

module.exports = { createStatic };
