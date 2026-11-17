#!/usr/bin/env node
/**
 * Tiny zero-dependency static server used by Playwright tests and Lighthouse
 * CI. Usage: node scripts/serve.mjs [port]
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const ROOT = process.cwd();
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4173);
// Only files that are part of the deployed static artifact may be served.
// This keeps .git/, CI scripts, tests and dependency folders private even
// though the server runs from the repository root.
const ROOT_FILES = new Set([
  "index.html", "sitemap.xml", "robots.txt", "favicon.ico",
  "icon.svg", "icon-192.png", "icon-192.webp", "icon-512.png", "icon-512.webp",
]);
const PUBLIC_DIRS = new Set(["assets", "data", "screenshots"]);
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

createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname.endsWith("/")) pathname += "index.html";
    // Split on both separators: on Windows a decoded %5c becomes a path
    // separator for join(), so checking only "/" would allow a bypass.
    const segments = pathname.split(/[\\/]/).filter(Boolean);
    const allowed =
      (segments.length === 1 && ROOT_FILES.has(segments[0])) ||
      (segments.length > 1 && PUBLIC_DIRS.has(segments[0]) && segments.every((s) => !s.startsWith(".")));
    if (!allowed) throw Object.assign(new Error("forbidden"), { code: "EACCES" });
    const file = normalize(join(ROOT, pathname));
    if (!file.startsWith(ROOT + sep)) throw Object.assign(new Error("forbidden"), { code: "EACCES" });
    const body = await readFile(file);
    res.writeHead(200, {
      "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "cache-control": "no-store",
      // Mirror the baseline security headers from vercel.json so local
      // Playwright tests see the same response as the deployed site. Lighthouse
      // CI uses staticDistDir and starts its own server, so it does not see these.
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": "camera=(), microphone=(), geolocation=()",
    });
    res.end(body);
  } catch (e) {
    res.writeHead(e.code === "EACCES" ? 403 : 404, { "content-type": "text/plain" });
    res.end("not found\n");
  }
}).listen(PORT, "127.0.0.1", () => console.log(`serve: http://127.0.0.1:${PORT} -> ${ROOT}`));
