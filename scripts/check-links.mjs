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
const URL_IDX = process.argv.indexOf("--url");
// "--file"/"--url" without a value used to surface as "cannot read
// undefined" or an ERR_INVALID_URL crash after the mode was already chosen;
// a "--url x --file y" combination used to run URL mode and silently ignore
// the file. Both are usage errors: reject them before any work starts.
const usage = (why) => {
  console.error(`check-links: ${why} — usage: node scripts/check-links.mjs [--offline] [--file index.html] [--url <base>]`);
  process.exit(1);
};
if (fileIdx > -1 && !process.argv[fileIdx + 1]) usage("--file needs a path");
if (URL_IDX > -1 && !process.argv[URL_IDX + 1]) usage("--url needs a base URL");
if (URL_IDX > -1 && fileIdx > -1) usage("--url and --file are mutually exclusive");
const FILE = fileIdx > -1 ? process.argv[fileIdx + 1] : "index.html";
const BASE = URL_IDX > -1 ? process.argv[URL_IDX + 1] : null;
const ROOT = process.cwd();
const TIMEOUT_MS = 20000;

const failures = [];
const warnings = [];
const softStatuses = new Set([403, 405, 429, 503, 999]);

function extract(html) {
  const locals = new Set();
  const remotes = new Set();
  const add = (raw, allowCommaSplit) => {
    const parts = allowCommaSplit ? raw.split(",") : [raw];
    for (let part of parts) {
      part = part.trim().split(/\s+/)[0];
      if (!part || part === "#" || /^(mailto:|tel:|data:|javascript:)/i.test(part)) continue;
      if (/^https?:\/\//i.test(part)) remotes.add(part);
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

async function fetchWithRetry(url) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        redirect: "follow",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { "user-agent": "le-studio-site-link-checker/1.0 (+site quality CI)" },
      });
      if (res.ok || !softStatuses.has(res.status) || attempt === 2)
        return { url, status: res.status, soft: softStatuses.has(res.status) && !res.ok, text: await res.text() };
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
  } catch (e) {
    // A missing ignore file is the normal case. A file that exists but
    // cannot be read is not: the ignore list is the documented carve-out
    // for registered-but-down deployments, so silently proceeding would
    // report known-dead URLs as failures. Say what happened and stop,
    // consistent with the "cannot read FILE" handling for the page itself.
    if (e.code !== "ENOENT") {
      console.error(`check-links: cannot read .lycheeignore (${e.message})`);
      process.exit(1);
    }
  }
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
  if (BASE) {
    // One fetch serves both jobs: the reachability gate AND the body that
    // every relative link is resolved against. A second unbounded request
    // doubled the load on the origin, could answer differently from the
    // gated response (links checked against a page the gate never approved),
    // and hung without any timeout of its own.
    const first = await fetchWithRetry(BASE);
    if (first.error || first.status >= 400) {
      console.error(`check-links: cannot fetch ${BASE} (${first.error ?? `HTTP ${first.status}`})`);
      process.exit(1);
    }
    html = first.text;
  } else {
    try {
      html = readFileSync(path.join(ROOT, FILE), "utf8");
    } catch {
      console.error(`check-links: cannot read ${FILE}`);
      process.exit(1);
    }
  }

  const ids = idsIn(html);
  const { locals, remotes } = extract(html);

  if (BASE) {
    const toCheck = new Set(remotes);
    for (const p of locals) {
      const [target] = p.split("#");
      if (!target) continue;
      toCheck.add(new URL(target, BASE).href);
    }
    console.log(`check-links: URL mode — ${BASE} (${toCheck.size} link(s)/asset(s))`);
    await checkRemotes([...toCheck]);
  } else {
    for (const p of locals) {
      const [target, hash] = p.split("#");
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
    process.exit(1);
  }
  console.log("check-links: OK — all targets resolve");
}

main();
