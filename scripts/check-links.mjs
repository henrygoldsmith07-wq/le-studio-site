#!/usr/bin/env node
/**
 * Broken-link checker. Zero dependencies.
 *
 * Modes:
 *   node scripts/check-links.mjs                 # local repo checks + network
 *   node scripts/check-links.mjs --offline       # local files/anchors only
 *   node scripts/check-links.mjs --url <base>    # validate a deployed page
 *
 * Local mode: hrefs/srcs must resolve to real files; #anchors must exist.
 * URL mode: fetches the page, resolves relative links against it and
 * verifies every link (including page assets) answers < 400. Hard failures
 * exit non-zero; probable bot-blocks (403/999) are warnings only.
 * URLs matching a prefix in .lycheeignore are skipped with a warning.
 */
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";

const OFFLINE = process.argv.includes("--offline");
const fileIdx = process.argv.indexOf("--file");
const FILE = fileIdx > -1 ? process.argv[fileIdx + 1] : "index.html";
const urlIdx = process.argv.indexOf("--url");
const BASE = urlIdx > -1 ? process.argv[urlIdx + 1] : null;
const ROOT = process.cwd();
const TIMEOUT_MS = 20000;

const failures = [];
const warnings = [];
// Only bot blocks are non-fatal. 429/503 are retried then fail the run.
const softStatuses = new Set([403, 405, 999]);

function extract(html) {
  const locals = new Set();
  const remotes = new Set();
  const add = (raw, allowCommaSplit) => {
    const parts = allowCommaSplit ? raw.split(",") : [raw];
    for (let part of parts) {
      part = part.trim().split(/\s+/)[0];
      if (!part || part === "#" || /^(mailto:|tel:|data:|javascript:)/i.test(part)) continue;
      if (part.startsWith("//")) remotes.add(`https:${part}`);
      else if (/^https?:\/\//i.test(part)) remotes.add(part);
      else locals.add(part);
    }
  };
  for (const m of html.matchAll(/(?:href|src|poster)=["']([^"']+)["']/gi)) add(m[1], false);
  for (const m of html.matchAll(/srcset=["']([^"']+)["']/gi)) add(m[1], true);
  for (const m of html.matchAll(/<meta[^>]+content=["'](https:[^"']+)["']/gi)) remotes.add(m[1]);
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
    try {
      (function walk(node) {
        if (typeof node === "string") return void (/^https:\/\//.test(node) && remotes.add(node));
        if (Array.isArray(node)) return node.forEach(walk);
        if (node && typeof node === "object") {
          for (const [k, v] of Object.entries(node)) if (k !== "@id" && k !== "@context") walk(v);
        }
      })(JSON.parse(m[1]));
    } catch {}
  }
  return { locals: [...locals], remotes: [...remotes] };
}

function idsIn(html) {
  return new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1]));
}

// Fragments may be percent-encoded (spaces, non-ASCII) while ids are raw.
function decodeFragment(hash) {
  if (!hash) return hash;
  try { return decodeURIComponent(hash); } catch { return hash; }
}

async function fetchWithRetry(url, withBody = false) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "user-agent": "le-studio-site-link-checker/1.0 (+site quality CI)" },
      });
      const soft = softStatuses.has(res.status) && !res.ok;
      const retryable = (res.status === 429 || res.status === 503) && attempt < 2;
      // res.url is the post-redirect address. Relative links in the document
      // resolve against it, not against the URL we requested (a preview URL
      // often redirects to a canonical host with a different base path).
      const result = { url, finalUrl: res.url || url, status: res.status, soft };
      if (withBody && (res.ok || (soft && attempt === 2))) result.body = await res.text();
      if (res.ok || (!soft && !retryable) || attempt === 2) return result;
      await res.arrayBuffer().catch(() => {}); // release the connection before retrying
    } catch (e) {
      if (attempt === 2)
        return { url, error: e.name === "TimeoutError" ? "timeout" : String(e.cause?.code ?? e.message) };
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function pool(items, size, fn) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: Math.min(size, queue.length) }, async () => {
      while (queue.length) await fn(queue.shift());
    })
  );
}

async function checkRemotes(urls) {
  let ignored = [];
  try {
    ignored = readFileSync(path.join(ROOT, ".lycheeignore"), "utf8")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  } catch {}
  const active = urls.filter((u) => !ignored.some((i) => u.startsWith(i)));
  const skipped = urls.length - active.length;
  if (skipped > 0)
    console.log(`check-links: ${skipped} URL(s) skipped via .lycheeignore`);
  const results = [];
  await pool(active, 6, async (url) => results.push(await fetchWithRetry(url)));
  results.sort((a, b) => a.url.localeCompare(b.url));
  for (const r of results) {
    if (r.error) failures.push(`${r.url} -> ${r.error}`);
    else if (r.soft) warnings.push(`${r.url} -> HTTP ${r.status} (possibly bot-blocked; not failing)`);
    else if (r.status >= 400) failures.push(`${r.url} -> HTTP ${r.status}`);
  }
}

async function main() {
  let html;
  let resolvedBase = BASE;
  if (BASE) {
    const first = await fetchWithRetry(BASE, true);
    if (first.soft) {
      console.warn(`  warn: ${BASE} -> HTTP ${first.status} (possibly bot-blocked; skipping URL checks)`);
      return;
    }
    if (first.error || first.status >= 400) {
      console.error(`check-links: cannot fetch ${BASE} (${first.error ?? `HTTP ${first.status}`})`);
      process.exitCode = 1;
      return;
    }
    html = first.body;
    resolvedBase = first.finalUrl || BASE;
    if (resolvedBase !== BASE) console.log(`check-links: followed redirect to ${resolvedBase}`);
  } else {
    try {
      html = readFileSync(path.join(ROOT, FILE), "utf8");
    } catch {
      console.error(`check-links: cannot read ${FILE}`);
      process.exitCode = 1;
      return;
    }
  }

  const ids = idsIn(html);
  const { locals, remotes } = extract(html);

  if (BASE) {
    const toCheck = new Set(remotes);
    for (const p of locals) {
      const [target, rawHash] = p.split("#");
      const hash = decodeFragment(rawHash);
      if (!target) {
        if (hash && !ids.has(hash)) failures.push(`in-page anchor #${hash} not found on ${BASE}`);
        continue;
      }
      toCheck.add(new URL(target, resolvedBase).href);
    }
    console.log(`check-links: URL mode — ${BASE} (${toCheck.size} link(s)/asset(s), resolved from ${resolvedBase})`);
    await checkRemotes([...toCheck]);
  } else {
    for (const p of locals) {
      const [target, rawHash] = p.split("#");
      const hash = decodeFragment(rawHash);
      if (!target) {
        if (!ids.has(hash)) failures.push(`in-page anchor #${hash} not found`);
        continue;
      }
      const fsPath = target.replace(/^\//, "").split("?")[0];
      if (!existsSync(path.join(ROOT, fsPath))) {
        failures.push(`local link target missing: ${p}`);
        continue;
      }
      if (hash && /\.html?$/i.test(target)) {
        const targetIds = idsIn(readFileSync(path.join(ROOT, fsPath), "utf8"));
        if (!targetIds.has(hash)) failures.push(`anchor #${hash} not found in ${target}`);
      }
    }
    if (!OFFLINE) {
      console.log(`check-links: checking ${remotes.length} remote URL(s)…`);
      await checkRemotes(remotes);
    } else {
      console.log("check-links: offline mode — network checks skipped");
    }
  }

  for (const w of warnings) console.warn(`  warn: ${w}`);
  if (failures.length) {
    for (const f of failures) console.error(`  fail: ${f}`);
    console.error(`check-links: FAILED (${failures.length} broken link(s)/target(s))`);
    // process.exit() here tears down undici handles still open from the fetch
    // pool and aborts the runtime on Windows/Node 24. Let main return cleanly.
    process.exitCode = 1;
    return;
  }
  console.log("check-links: OK — all targets resolve");
}

main();
