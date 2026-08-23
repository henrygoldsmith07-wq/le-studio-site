#!/usr/bin/env node
/**
 * Refreshes product screenshots from the live apps using Playwright
 * (chromium). Files that cannot be captured are left untouched so a flaky
 * deploy never blanks the marketing site. WebP variants regenerate via
 * scripts/optimize-images.mjs afterwards.
 *
 *   node scripts/capture-screenshots.mjs [--only home]
 */
import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";

const APP = process.env.FRENCH_APP_URL ?? "https://claude-code-alpha-nine.vercel.app/";
const ONLY = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;

// Candidates are tried in order; first route that answers wins.
const TARGETS = [
  { name: "home", url: APP, candidates: ["/"] },
  { name: "arena", url: APP, candidates: ["/arena", "/#/arena", "/?screen=arena"] },
  { name: "vocab", url: APP, candidates: ["/vocab", "/review", "/#/vocab", "/?screen=vocab"] },
];

async function capture(target, browser) {
  for (const route of target.candidates) {
    const url = new URL(route, target.url).href;
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      colorScheme: "light",
      locale: "en-GB",
    });
    try {
      const res = await page.goto(url, { waitUntil: "networkidle", timeout: 45000 });
      if (!res || !res.ok()) throw new Error(`HTTP ${res ? res.status() : "no response"}`);
      await page.waitForTimeout(2500); // fonts, charts, lazy hydration
      await page.screenshot({ path: `screenshots/${target.name}.png` }); // viewport shot, like a real device
      console.log(`  ok: ${target.name} <- ${url}`);
      return true;
    } catch {
      // try next candidate
    } finally {
      await page.close();
    }
  }
  return false;
}

const browser = await chromium.launch();
const updated = [];
try {
  for (const t of TARGETS) {
    if (ONLY && !ONLY.includes(t.name)) continue;
    const ok = await capture(t, browser);
    if (ok) updated.push(`screenshots/${t.name}.png`);
    else if (existsSync(`screenshots/${t.name}.png`))
      console.warn(`  keep: screenshots/${t.name}.png (capture failed, previous version kept)`);
    else console.error(`  fail: no screenshot available for ${t.name}`);
  }
} finally {
  await browser.close();
}

if (updated.length) {
  const r = spawnSync(process.execPath, ["scripts/optimize-images.mjs", ...updated], { stdio: "inherit" });
  process.exit(r.status ?? 0);
}
console.log("capture-screenshots: nothing updated");
