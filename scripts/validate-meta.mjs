#!/usr/bin/env node
/**
 * Validates SEO metadata, Open Graph tags, structured data, canonical
 * consistency, sitemap/robots agreement and local-asset integrity.
 * Zero dependencies. Exits non-zero on any failure.
 *
 *   node scripts/validate-meta.mjs
 *   SITE_URL=https://example.com node scripts/validate-meta.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const SITE = (
  process.env.SITE_URL ||
  "https://le-studio-site-henrygoldsmith07-9188s-projects.vercel.app"
).replace(/\/+$/, "");

const errors = [];
const warnings = [];
const need = (ok, msg) => { if (!ok) errors.push(msg); };

function metaTag(html, key) {
  const re = new RegExp(`<meta[^>]*?(?:name|property)=["']${key}["'][^>]*?>`, "i");
  const tag = html.match(re)?.[0] ?? "";
  return tag.match(/content=["']([^"']*)["']/i)?.[1] ?? null;
}

let ok = true;
try {
  var html = readFileSync("index.html", "utf8");
} catch {
  console.error("validate-meta: index.html not readable (run from repo root)");
  process.exit(1);
}

// ---- Core SEO ----
const title = html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? null;
need(!!title, "missing <title>");
if (title && title.length > 70) warnings.push(`title is ${title.length} chars (>70 may truncate in SERPs)`);
const desc = metaTag(html, "description");
need(!!desc && desc.length >= 50, "meta description missing or too short (<50 chars)");
if (desc && desc.length > 400) warnings.push("meta description >400 chars");

const canonical = html.match(/<link[^>]+rel=["']canonical["'][^>]*>/i)?.[0]
  ?.match(/href=["']([^"']+)["']/i)?.[1] ?? null;
need(!!canonical, "missing rel=canonical");
if (!canonical) process.exit(report());
need(canonical === `${SITE}/`, `canonical "${canonical}" !== expected "${SITE}/"`);

const robotsMeta = metaTag(html, "robots");
if (robotsMeta && !/index/i.test(robotsMeta)) errors.push(`robots meta blocks indexing: "${robotsMeta}"`);

// ---- Open Graph / Twitter ----
for (const p of ["og:title", "og:description", "og:url", "og:image", "og:type", "og:site_name", "og:image:alt"]) {
  need(metaTag(html, p), `missing og property ${p}`);
}
for (const n of ["twitter:card", "twitter:title", "twitter:description", "twitter:image"]) {
  need(metaTag(html, n), `missing twitter meta ${n}`);
}
need(metaTag(html, "og:url") === canonical, "og:url must equal canonical");
const ogImage = metaTag(html, "og:image");
if (ogImage) need(/^https:\/\//.test(ogImage), "og:image must be absolute https");
need(metaTag(html, "og:image") === metaTag(html, "twitter:image"), "twitter:image should match og:image");
need(["summary", "summary_large_image"].includes(metaTag(html, "twitter:card") ?? ""), "twitter:card must be summary or summary_large_image");

// ---- Structured data ----
const jsonLd = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)]
  .map((m) => m[1]);
need(jsonLd.length >= 1, "no JSON-LD block found");
let graph = null;
try {
  const parsed = JSON.parse(jsonLd[0]);
  graph = parsed["@graph"] ?? [parsed];
} catch (e) {
  need(false, `JSON-LD does not parse: ${e.message}`);
}
if (graph) {
  const types = graph.map((n) => n["@type"]);
  for (const t of ["Organization", "WebSite", "ItemList", "FAQPage"]) {
    need(types.includes(t), `JSON-LD graph missing @type ${t}`);
  }
  const itemList = graph.find((n) => n["@type"] === "ItemList");
  if (itemList) need((itemList.itemListElement ?? []).length >= 3, "ItemList needs >=3 products");
  for (const item of itemList?.itemListElement ?? []) {
    const app = item.item ?? {};
    for (const k of ["name", "url", "description", "applicationCategory", "operatingSystem"]) {
      need(app[k], `product #${item.position} missing ${k}`);
    }
    need(app.offers?.price === "0" || Number(app.offers?.price) === 0, `product ${app.name}: offer price must be 0`);
  }
  const faq = graph.find((n) => n["@type"] === "FAQPage");
  if (faq) need((faq.mainEntity ?? []).length >= 4, "FAQPage needs >=4 questions");

  // every URL/@id anywhere in the graph must be absolute https on an allowed origin
  const origins = [
    SITE,
    "https://claude-code-alpha-nine.vercel.app",
    "https://solstice-calendar.vercel.app",
    "https://github.com",
  ];
  (function walk(node) {
    if (typeof node === "string") return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        if ((k === "url" || k === "@id") && typeof v === "string" && v !== "") {
          need(
            /^https:\/\//.test(v) && origins.some((o) => v.startsWith(o)),
            `structured-data ${k} not absolute/allowed: "${v}"`
          );
        } else walk(v);
      }
    }
  })(graph);
}

// ---- Sitemap + robots.txt ----
let sitemap = "";
try { sitemap = readFileSync("sitemap.xml", "utf8"); } catch { need(false, "sitemap.xml missing"); }
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
// A sitemap that parses but advertises zero URLs (truncated regeneration,
// an emptied <urlset>) is exactly what search engines would index: nothing.
need(locs.length >= 1, "sitemap.xml contains no <loc> — a zero-URL sitemap de-indexes the site");
const loc = locs[0];
if (loc) need(loc === canonical, `sitemap <loc> "${loc}" !== canonical`);
// lastmod must track the last real content change (index.html or app.js),
// otherwise search engines keep the previous content cached. The date of
// each file's last commit is what a real deployment would serve from.
const contentDates = ["index.html", "assets/app.js"].map((f) => {
  try {
    return execFileSync("git", ["log", "-1", "--format=%ad", "--date=short", "--", f], { encoding: "utf8" }).trim();
  } catch {
    return null; // not a git checkout (e.g. tarball export) — skip the check
  }
}).filter(Boolean);
const lastmod = sitemap.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1]?.trim() ?? null;
if (lastmod && !/^\d{4}-\d{2}-\d{2}$/.test(lastmod)) {
  need(false, `sitemap lastmod "${lastmod}" is not a YYYY-MM-DD date (W3C Datetime full-date required)`);
} else if (lastmod) {
  // Shape alone is not enough ("2026-13-45" matches): verify the components
  // name a real calendar day before trusting the freshness comparison.
  const [y, m, d] = lastmod.split("-").map(Number);
  const real = new Date(Date.UTC(y, m - 1, d));
  const valid =
    real.getUTCFullYear() === y && real.getUTCMonth() === m - 1 && real.getUTCDate() === d;
  need(valid, `sitemap lastmod "${lastmod}" is not a real calendar date`);
  if (valid && contentDates.length) {
    const newest = contentDates.sort().at(-1);
    need(
      lastmod >= newest,
      `sitemap lastmod ${lastmod} is older than the newest content change (${newest}) — refresh it`
    );
  }
}
let robots = "";
try { robots = readFileSync("robots.txt", "utf8"); } catch { need(false, "robots.txt missing"); }
const smLine = robots.match(/^Sitemap:\s*(\S+)/mi)?.[1];
need(smLine === `${SITE}/sitemap.xml`, 'robots.txt Sitemap line must point at SITE/sitemap.xml');
need(/^\s*User-agent:\s*\*\s*$/im.test(robots) && /^\s*Allow:\s*\/\s*$/im.test(robots), "robots.txt must allow all user agents");

// ---- Local assets referenced by the page must exist ----
// Only genuine relative/absolute filesystem paths may reach the disk checks:
// protocol-relative ("//host/x") URLs are remote references, not local assets,
// and must not be resolved against the repository.
const refs = new Set();
for (const m of html.matchAll(/(?:src|href|srcset)=["']([^"']+)["']/gi)) {
  for (const part of m[1].split(",")) {
    let u = part.trim().split(/\s+/)[0];
    if (!u || u.startsWith("#")) continue;
    if (/^(https?:|mailto:|tel:|data:|javascript:)/i.test(u)) continue;
    if (u.startsWith("//")) continue; // protocol-relative URL: remote, not local
    u = u.replace(/\?[^?]*$/, "").split("#")[0];
    if (u) refs.add(u.replace(/^\//, ""));
  }
}
const ROOT = path.resolve(".");
const schemeRe = /^[a-z][a-z0-9+.-]*:/i;
const checkLocal = (raw, label) => {
  if (schemeRe.test(raw)) return; // absolute URL — not a repo asset
  const abs = path.normalize(path.join(ROOT, raw));
  if (!abs.startsWith(ROOT + path.sep)) return; // escapes the deploy root: not a local asset
  need(existsSync(abs), `${label}: ${raw}`);
};
if (/<base\s/i.test(html)) {
  // With <base href>, document-relative refs resolve against the base URL
  // rather than the deploy root, so the disk checks below would be wrong.
  warnings.push("<base> element found — local-asset existence checks skipped");
} else {
  for (const r of ["assets/app.js", ...refs]) checkLocal(r, "referenced asset missing on disk");
  for (const src of [...html.matchAll(/<source[^>]+srcset=["']([^"']+)["']/gi)].map((m) => m[1])) {
    checkLocal(src.split(/\s+/)[0], "<picture> source missing on disk");
  }
}

// ---- Accessibility baseline: every img needs an alt attribute ----
for (const img of html.matchAll(/<img\b[^>]*>/gi)) {
  need(/\balt=/.test(img[0]), `<img> without alt attribute: ${img[0].slice(0, 80)}…`);
}

// ---- Accessibility baseline: aria-label only where the role allows naming ----
// Generic containers (div, span, p, pre, ...) have no accessible role, so an
// aria-label on them is ignored by assistive technology (WCAG 4.1.2; axe
// flags this as aria-prohibited-attr, impact "serious"). The list mirrors
// axe-core's own bundled element spec (namingProhibited). An explicit role=
// (e.g. role="img" on a flow-oriented <pre>) makes naming legitimate.
const NAMING_PROHIBITED = new Set([
  "abbr", "b", "bdi", "bdo", "body", "caption", "cite", "code", "data", "dd", "del",
  "div", "em", "figcaption", "i", "ins", "kbd", "label", "legend", "mark", "p",
  "pre", "q", "rp", "rt", "s", "samp", "small", "span", "strong", "sub", "sup",
  "time", "u", "var",
]);
for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*>/gi)) {
  const tag = m[1].toLowerCase();
  if (!NAMING_PROHIBITED.has(tag)) continue;
  const attrs = m[0];
  const named = /\s(aria-label|aria-labelledby)=/.test(attrs);
  const hasRole = /\srole\s*=/.test(attrs);
  if (named && !hasRole) {
    errors.push(`<${tag}> carries aria-label without an explicit role (its role prohibits naming)`);
  }
}

// ---- Live-status wiring vs generated data ----
let products = null;
try {
  products = JSON.parse(readFileSync("data/products.json", "utf8"));
  need(products.products && Object.keys(products.products).length >= 5, "data/products.json has too few entries");
  need(!Number.isNaN(Date.parse(products.generatedAt)), "products.generatedAt invalid");
  for (const [repo, p] of Object.entries(products.products)) {
    for (const k of ["repo", "url", "stars", "pushedAt"]) need(k in p, `products.json[${repo}] missing ${k}`);
    need(p.repo === repo, `products.json key/repo mismatch: ${repo}`);
    need(typeof p.repo === "string" && p.repo.length > 0, `products.json[${repo}].repo must be a non-empty string`);
    need(typeof p.url === "string" && /^https:\/\//.test(p.url), `products.json[${repo}].url must be an absolute https URL`);
    for (const k of ["stars", "forks", "openIssues"]) {
      need(Number.isInteger(p[k]) && p[k] >= 0, `products.json[${repo}].${k} must be a non-negative integer`);
    }
    need(typeof p.pushedAt === "string" && !Number.isNaN(Date.parse(p.pushedAt)), `products.json[${repo}].pushedAt must be a valid date`);
    need(typeof p.archived === "boolean", `products.json[${repo}].archived must be boolean`);
  }
} catch (e) {
  need(false, `data/products.json unreadable: ${e.message}`);
}
for (const repo of [...html.matchAll(/data-live-repo=["']([^"']+)["']/g)].map((m) => m[1])) {
  if (products) need(repo in products.products, `page references repo with no data entry: ${repo}`);
}
if (products) {
  const wired = new Set([...html.matchAll(/data-live-repo=["']([^"']+)["']/g)].map((m) => m[1]));
  for (const repo of Object.keys(products.products)) {
    if (!wired.has(repo)) warnings.push(`products.json entry never rendered on page: ${repo}`);
  }
}

function report() {
  for (const w of warnings) console.warn(`  warn: ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`  fail: ${e}`);
    console.error(`validate-meta: FAILED (${errors.length} error(s), ${warnings.length} warning(s))`);
    return 1;
  }
  console.log(`validate-meta: OK — canonical ${canonical}, ${graph ? graph.length : 0} JSON-LD nodes, ${warnings.length} warning(s)`);
  return 0;
}
process.exit(report());
