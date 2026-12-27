#!/usr/bin/env node
/**
 * Refreshes product screenshots from the live apps using Playwright
 * (chromium). Files that cannot be captured are left untouched so a flaky
 * deploy never blanks the marketing site. WebP variants regenerate via
 * scripts/optimize-images.mjs afterwards.
 *
 * The French app is a single-page tab app: its screens have no URL routes,
 * and a fresh browser context always opens the first-run onboarding dialog
 * ("Getting started") over the Today tab. So each capture dismisses
 * onboarding, then clicks the tab in the bottom navigation. A capture that
 * comes out byte-identical to another target's is treated as a failed
 * capture (the tab never changed) and the previous file is kept.
 *
 *   node scripts/capture-screenshots.mjs [--only home]
 */
import { existsSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";

const APP = process.env.FRENCH_APP_URL ?? "https://french-practice-ivory.vercel.app";
const ONLY = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1].split(",") : null;

const TARGETS = [
  { name: "home", tab: "Today" },
  { name: "arena", tab: "Speak" },
  { name: "vocab", tab: "Review" },
];

async function dismissOnboarding(page) {
  const dialog = page.locator('[role="dialog"][aria-label="Getting started"]');
  try {
    await dialog.waitFor({ state: "visible", timeout: 5000 });
  } catch {
    return; // returning learner: no picker
  }
  await dialog.getByRole("button", { name: "Skip", exact: true }).click();
  await dialog.waitFor({ state: "detached", timeout: 10000 });
}

async function capture(target, browser) {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    locale: "en-GB",
  });
  try {
    const res = await page.goto(APP, { waitUntil: "networkidle", timeout: 45000 });
    if (!res || !res.ok()) throw new Error(`HTTP ${res ? res.status() : "no response"}`);
    await dismissOnboarding(page);
    const tab = page.locator('nav[aria-label="Main navigation"] button', { hasText: target.tab });
    await tab.click({ timeout: 10000 });
    await page.waitForFunction(
      (label) => {
        const nav = document.querySelector('nav[aria-label="Main navigation"]');
        if (!nav) return false;
        return [...nav.querySelectorAll("button")].some(
          (b) => b.textContent.trim() === label && b.getAttribute("aria-current") === "page"
        );
      },
      target.tab,
      { timeout: 10000 }
    );
    await page.waitForTimeout(2500); // fonts, charts, lazy hydration
    return await page.screenshot(); // viewport shot, like a real device
  } finally {
    await page.close();
  }
}

const browser = await chromium.launch();
const shots = new Map();
try {
  for (const t of TARGETS) {
    if (ONLY && !ONLY.includes(t.name)) continue;
    try {
      shots.set(t.name, await capture(t, browser));
    } catch (e) {
      console.warn(`  fail: ${t.name} (${String(e.message).split("\n")[0]})`);
    }
  }
} finally {
  await browser.close();
}

const updated = [];
const seen = new Map();
for (const t of TARGETS) {
  if (ONLY && !ONLY.includes(t.name)) continue;
  if (!shots.has(t.name)) {
    if (existsSync(`screenshots/${t.name}.png`))
      console.warn(`  keep: screenshots/${t.name}.png (capture failed, previous version kept)`);
    else console.error(`  fail: no screenshot available for ${t.name}`);
    continue;
  }
  const buf = shots.get(t.name);
  const hash = createHash("sha256").update(buf).digest("hex");
  if (seen.has(hash)) {
    console.warn(
      `  keep: screenshots/${t.name}.png (identical to ${seen.get(hash)} — the ${t.tab} tab did not render a different screen)`
    );
    continue;
  }
  seen.set(hash, t.name);
  writeFileSync(`screenshots/${t.name}.png`, buf);
  updated.push(`screenshots/${t.name}.png`);
  console.log(`  ok: ${t.name} <- ${APP} (${t.tab} tab)`);
}

if (updated.length) {
  const r = spawnSync(process.execPath, ["scripts/optimize-images.mjs", ...updated], { stdio: "inherit" });
  process.exit(r.status ?? 0);
}
console.log("capture-screenshots: nothing updated");
