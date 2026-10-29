/**
 * Offline tests for scripts/validate-meta.mjs's sitemap gate (node:test, no
 * browser, no network).
 *
 * The validator reads ./index.html relative to its cwd, so each case runs it
 * in a throwaway sandbox that mirrors the files it needs, swapping only the
 * sitemap fixture. (execFileSync("git", ...) fails there, which the script
 * treats as "not a git checkout — skip the freshness comparison"; the
 * lastmod shape/validity assertions still run.)
 *
 *   node tests/validate-meta.test.mjs        (or: node --test)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const VALIDATOR = fileURLToPath(new URL("../scripts/validate-meta.mjs", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

// Files the validator reads (or checks on disk) — staged into each sandbox.
const COPIED = ["index.html", "robots.txt", "data/products.json", "assets/app.js"];
const TOUCHED = [
  "icon-192.png",
  "icon.svg",
  "screenshots/home.png",
  "screenshots/home.webp",
  "screenshots/arena.png",
  "screenshots/arena.webp",
  "screenshots/vocab.png",
  "screenshots/vocab.webp",
];

const CANONICAL = "https://le-studio-site-henrygoldsmith07-9188s-projects.vercel.app/";

const sitemapWith = (lastmod) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>${CANONICAL}</loc>${
    lastmod === undefined ? "" : `\n    <lastmod>${lastmod}</lastmod>`
  }\n  </url>\n</urlset>\n`;

function runWithSitemap(sitemapText, mutateProducts) {
  const dir = mkdtempSync(join(tmpdir(), "validate-meta-test-"));
  try {
    for (const f of COPIED) {
      const dest = join(dir, f);
      mkdirSync(join(dest, ".."), { recursive: true });
      copyFileSync(join(REPO_ROOT, f), dest);
    }
    for (const f of TOUCHED) {
      const dest = join(dir, f);
      mkdirSync(join(dest, ".."), { recursive: true });
      writeFileSync(dest, "");
    }
    if (mutateProducts) {
      const productsPath = join(dir, "data/products.json");
      const products = JSON.parse(readFileSync(productsPath, "utf8"));
      mutateProducts(products);
      writeFileSync(productsPath, JSON.stringify(products));
    }
    writeFileSync(join(dir, "sitemap.xml"), sitemapText);
    const r = spawnSync(process.execPath, [VALIDATOR], { cwd: dir, encoding: "utf8", timeout: 30000 });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("validate-meta: a sitemap with no <loc> fails — a zero-URL sitemap de-indexes the site", () => {
  const r = runWithSitemap(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n</urlset>\n`
  );
  assert.equal(r.status, 1, `expected failure, got:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /no <loc>/);
});

test("validate-meta: a non-date lastmod fails instead of sailing through the freshness gate", () => {
  // "soon" sorts above any ISO date, so the old string comparison treated it
  // as fresher than every real content change.
  const r = runWithSitemap(sitemapWith("soon"));
  assert.equal(r.status, 1, `expected failure, got:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /not a YYYY-MM-DD date/);
});

test("validate-meta: a shaped-but-impossible lastmod fails (calendar round-trip)", () => {
  // 2026-13-45 matches \d{4}-\d{2}-\d{2} and sorts above every real date.
  const r = runWithSitemap(sitemapWith("2026-13-45"));
  assert.equal(r.status, 1, `expected failure, got:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /not a real calendar date/);
});

test("validate-meta: a valid, current lastmod still passes", () => {
  const r = runWithSitemap(sitemapWith("2026-10-29"));
  assert.equal(r.status, 0, `expected OK, got:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /validate-meta: OK/);
});

test("validate-meta: a sitemap without lastmod still passes", () => {
  const r = runWithSitemap(sitemapWith(undefined));
  assert.equal(r.status, 0, `expected OK, got:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /validate-meta: OK/);
});

test("validate-meta: malformed product field types fail the live-status contract", () => {
  const r = runWithSitemap(sitemapWith("2026-10-29"), (products) => {
    const first = Object.values(products.products)[0];
    first.stars = "0";
  });
  assert.equal(r.status, 1, `expected failure, got:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stderr, /stars must be a non-negative integer/);
});
