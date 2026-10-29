#!/usr/bin/env node
/**
 * Tiny zero-dependency static server used by Playwright tests and Lighthouse
 * CI. Usage: node scripts/serve.mjs [port]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, join, normalize, relative, sep } from "node:path";

const ROOT = process.cwd();
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4173);

// Serve only files under ROOT. Called after normalization so that any
// remaining ".." (e.g. from %2e%2e decoding) is caught. Note: req.url must be
// parsed by URL *before* decodeURIComponent — URL normalises raw dot segments,
// while decoding first would hand raw "../" to this check. Directory-style
// paths (".../") get index.html appended before containment so that "/" maps
// to ROOT/index.html rather than being rejected as ROOT itself.
function safeJoin(urlPathname) {
  let decoded = decodeURIComponent(urlPathname);
  if (decoded.endsWith("/")) decoded += "index.html";
  const abs = normalize(join(ROOT, decoded));
  const rel = relative(ROOT, abs);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null;
  return abs;
}
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    const target = safeJoin(url.pathname);
    if (!target) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("forbidden\n");
      return;
    }
    const body = await readFile(target);
    res.writeHead(200, {
      "content-type": TYPES[extname(target).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(body);
  } catch (e) {
    if (e instanceof URIError) {
      res.writeHead(400, { "content-type": "text/plain" });
      res.end("bad request\n");
      return;
    }
    res.writeHead(e.code === "EACCES" ? 403 : 404, { "content-type": "text/plain" });
    res.end("not found\n");
  }
});
server.on("error", (e) => {
  console.error(`serve: cannot listen on 127.0.0.1:${PORT} — ${e.message}`);
  process.exit(1);
});
server.listen(PORT, "127.0.0.1", () => {
  // Report the *bound* port: with PORT=0 (or an ephemeral port from the
  // environment) the requested number is not the one actually serving.
  console.log(`serve: http://127.0.0.1:${server.address().port} -> ${ROOT}`);
});
