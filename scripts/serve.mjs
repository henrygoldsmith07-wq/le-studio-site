#!/usr/bin/env node
/**
 * Tiny zero-dependency static server used by Playwright tests and Lighthouse
 * CI. Usage: node scripts/serve.mjs [port]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, isAbsolute, join, normalize, relative, sep } from "node:path";

const ROOT = process.cwd();
const RAW_PORT = process.argv[2] ?? process.env.PORT ?? 4173;
const PORT = Number(RAW_PORT);

// A non-numeric or out-of-range port used to surface as Node's raw
// "RangeError [ERR_SOCKET_BAD_PORT]" stack trace from server.listen();
// report it as a one-line usage error instead so humans and CI logs see
// what was wrong with the invocation.
if (String(RAW_PORT).trim() === "" || !Number.isInteger(PORT) || PORT < 0 || PORT > 65535) {
  console.error(`serve: invalid port "${RAW_PORT}" — pass 0-65535: node scripts/serve.mjs [port]`);
  process.exit(1);
}

// Serve only files under ROOT. Two independent layers:
//
// 1. rejectsRawPath() runs on the RAW request target, before URL parsing.
//    Node's URL parser resolves dot segments (RFC 3986 §5.2.4), so a raw
//    "/../secret" arrives here as "/secret" and would sail through the
//    containment check below while the file actually read is the one above
//    ROOT. Dot segments (plain, percent-encoded or mixed) are therefore
//    refused outright.
// 2. safeJoin() then decodes the URL-parsed path exactly once, after
//    refusing encoded path separators — so decoding can never create path
//    structure, and no in-root file becomes reachable through the encoding
//    of its name (e.g. /data%2fproducts.json).
function rejectsRawPath(rawTarget) {
  const q = rawTarget.indexOf("?");
  const path = q === -1 ? rawTarget : rawTarget.slice(0, q);
  // "..", ".%2e", "%2e.", "%2e%2e" — each preceded by a separator (or the
  // start of the target) and followed by a separator (or the end).
  return /(?:^|[\\/])(?:%2e|\.){2}(?:$|[\\/]|%2f|%5c)/i.test(path);
}

function safeJoin(urlPathname) {
  if (/%(?:2f|5c)[^%]*$|%(?:2f|5c)$/i.test(urlPathname)) {
    return null; // %2f, %5C or a trailing half of one: separators, not names
  }
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null; // malformed percent-encoding: a bad request, not a file
  }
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
    if (rejectsRawPath(req.url ?? "/")) {
      res.writeHead(403, { "content-type": "text/plain" });
      res.end("forbidden\n");
      return;
    }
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
      // Query-string decoding (safeJoin handles path decoding itself).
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
