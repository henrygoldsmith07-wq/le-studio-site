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
import { createHash } from "node:crypto";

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
  // every product CTA on the page must be listed in the JSON-LD ItemList
  // (URLs excluded in .lycheeignore, e.g. the dead RTK site, are skipped)
  let ignoredLinks = [];
  try {
    ignoredLinks = readFileSync(".lycheeignore", "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  } catch {}
  const listedUrls = new Set((itemList?.itemListElement ?? []).map((i) => (i.item?.url ?? "").replace(/\/$/, "")));
  for (const m of html.matchAll(/<a\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/class="cta"/.test(tag)) continue;
    const href = tag.match(/href="([^"]+)"/)?.[1] ?? "";
    if (!/^https?:\/\//i.test(href)) continue;
    if (ignoredLinks.some((i) => href.startsWith(i))) continue;
    need(listedUrls.has(href.replace(/\/$/, "")), `product CTA ${href} is not in the JSON-LD ItemList`);
  }
  const faq = graph.find((n) => n["@type"] === "FAQPage");
  if (faq) need((faq.mainEntity ?? []).length >= 4, "FAQPage needs >=4 questions");

  // every URL/@id anywhere in the graph must be absolute https on an allowed origin
  const origins = [
    SITE,
    "https://french-practice-ivory.vercel.app",
    "https://solstice-calendar.vercel.app",
    "https://food-shopping-os.vercel.app",
    "https://revise-gray.vercel.app",
    "https://arise-jet-six.vercel.app",
    "https://emotion-tracker-ten.vercel.app",
    "https://daily-debate-brown.vercel.app",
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
const loc = sitemap.match(/<loc>([^<]+)<\/loc>/)?.[1];
if (loc) need(loc === canonical, `sitemap <loc> "${loc}" !== canonical`);
const lastmod = sitemap.match(/<lastmod>([^<]+)<\/lastmod>/i)?.[1];
need(!!lastmod && !Number.isNaN(Date.parse(lastmod)), "sitemap <lastmod> missing or invalid");
if (lastmod && !Number.isNaN(Date.parse(lastmod))) {
  const ageDays = (Date.now() - Date.parse(lastmod)) / 86400000;
  if (ageDays > 180) warnings.push(`sitemap <lastmod> is ${Math.round(ageDays)} days old`);
}
let robots = "";
try { robots = readFileSync("robots.txt", "utf8"); } catch { need(false, "robots.txt missing"); }
const smLine = robots.match(/^Sitemap:\s*(\S+)/mi)?.[1];
need(smLine === `${SITE}/sitemap.xml`, 'robots.txt Sitemap line must point at SITE/sitemap.xml');
need(/^\s*User-agent:\s*\*\s*$/im.test(robots) && /^\s*Allow:\s*\/\s*$/im.test(robots), "robots.txt must allow all user agents");

// ---- Lighthouse configs must agree, and the preview one must not start a server ----
try {
  const localLh = JSON.parse(readFileSync("lighthouserc.json", "utf8"));
  const previewLh = JSON.parse(readFileSync("lighthouserc.preview.json", "utf8"));
  need(
    JSON.stringify(localLh.ci?.assert) === JSON.stringify(previewLh.ci?.assert),
    "Lighthouse budgets differ between lighthouserc.json and lighthouserc.preview.json"
  );
  need(
    !Object.hasOwn(previewLh.ci?.collect ?? {}, "staticDistDir"),
    "preview Lighthouse config must not set staticDistDir (breaks remote urls)"
  );
} catch (e) {
  need(false, `Lighthouse configs unreadable: ${e.message}`);
}

// ---- Local assets referenced by the page must exist ----
const refs = new Set();
for (const m of html.matchAll(/(?:src|href|srcset)=["']([^"']+)["']/gi)) {
  for (const part of m[1].split(",")) {
    let u = part.trim().split(/\s+/)[0];
    if (!u || u.startsWith("#")) continue;
    if (/^(https?:|mailto:|tel:|data:|javascript:)/i.test(u) || u.startsWith("//")) continue;
    u = u.replace(/\?[^?]*$/, "").split("#")[0];
    if (u) refs.add(u.replace(/^\//, ""));
}
}
for (const r of ["assets/app.js", ...refs]) {
  need(existsSync(r), `referenced asset missing on disk: ${r}`);
}
for (const src of [...html.matchAll(/<source[^>]+srcset=["']([^"']+)["']/gi)].map((m) => m[1])) {
  const f = src.split(/\s+/)[0];
  if (/^https?:\/\//i.test(f) || f.startsWith("//")) continue;
  need(existsSync(f.replace(/^\//, "")), `<picture> source missing on disk: ${f}`);
}

// ---- Accessibility baseline: every img needs an alt attribute ----
for (const img of html.matchAll(/<img\b[^>]*>/gi)) {
  need(/\balt=/.test(img[0]), `<img> without alt attribute: ${img[0].slice(0, 80)}…`);
}

// Duplicate ids break anchor targets and duplicate CTA names collapse analytics.
const allIds = [...html.matchAll(/\bid=["']([^"']+)["']/gi)].map((m) => m[1]);
for (const id of new Set(allIds.filter((v, i) => allIds.indexOf(v) !== i))) {
  need(false, `duplicate id in page: #${id}`);
}
const ctaIds = [...html.matchAll(/data-cta=["']([^"']+)["']/gi)].map((m) => m[1]);
for (const id of new Set(ctaIds.filter((v, i) => ctaIds.indexOf(v) !== i))) {
  need(false, `duplicate data-cta id in page: ${id}`);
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
  }
} catch (e) {
  need(false, `data/products.json unreadable: ${e.message}`);
  products = null; // otherwise the guards below re-throw on a missing products object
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


// ---- Product screenshots must be three different images ----
// The capture script keeps a duplicate instead of overwriting, so a stale
// placeholder can survive every refresh. Fail instead of shipping three copies.
{
  const names = ["home", "arena", "vocab"];
  for (const ext of ["png", "webp"]) {
    const hashes = names.map((n) => {
      const p = `screenshots/${n}.${ext}`;
      return existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : null;
    });
    if (hashes.some((h) => !h)) continue;
    need(new Set(hashes).size === hashes.length, `screenshots/*.${ext} are not distinct images (${names.join("/")} share one file)`);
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
