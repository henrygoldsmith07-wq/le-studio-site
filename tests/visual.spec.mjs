import { test, expect } from "@playwright/test";

// Hermetic fixtures: the live status lines render "updated Xd ago" from
// Date.now() and data/products.json is refreshed daily by the freshness
// workflow, so without a fixed clock and a fixed payload the baselines drift
// every day. FIXED_TIME is pinned to when the current baselines were
// generated so the rendered relative dates match them exactly.
const FIXED_TIME = new Date("2026-12-27T12:00:00Z");
const PRODUCTS = {
  products: {
    "henrygoldsmith07-wq/arise": { repo: "henrygoldsmith07-wq/arise", url: "https://github.com/henrygoldsmith07-wq/arise", stars: 0, pushedAt: "2026-12-23T12:36:50Z", openIssues: 0, archived: false },
    "henrygoldsmith07-wq/daily-debate": { repo: "henrygoldsmith07-wq/daily-debate", url: "https://github.com/henrygoldsmith07-wq/daily-debate", stars: 0, pushedAt: "2026-12-23T12:04:06Z", openIssues: 1, archived: false },
    "henrygoldsmith07-wq/emotion-tracker": { repo: "henrygoldsmith07-wq/emotion-tracker", url: "https://github.com/henrygoldsmith07-wq/emotion-tracker", stars: 0, pushedAt: "2026-11-16T17:43:29Z", openIssues: 0, archived: false },
    "henrygoldsmith07-wq/food-shopping-os": { repo: "henrygoldsmith07-wq/food-shopping-os", url: "https://github.com/henrygoldsmith07-wq/food-shopping-os", stars: 0, pushedAt: "2026-12-23T12:32:23Z", openIssues: 0, archived: false },
    "henrygoldsmith07-wq/french-practice": { repo: "henrygoldsmith07-wq/french-practice", url: "https://github.com/henrygoldsmith07-wq/french-practice", stars: 0, pushedAt: "2026-12-23T08:06:53Z", openIssues: 0, archived: false },
    "henrygoldsmith07-wq/revise": { repo: "henrygoldsmith07-wq/revise", url: "https://github.com/henrygoldsmith07-wq/revise", stars: 0, pushedAt: "2026-12-23T12:05:53Z", openIssues: 0, archived: false },
    "henrygoldsmith07-wq/rtk": { repo: "henrygoldsmith07-wq/rtk", url: "https://github.com/henrygoldsmith07-wq/slimout", stars: 0, pushedAt: "2026-11-16T15:36:41Z", openIssues: 0, archived: false },
    "henrygoldsmith07-wq/solstice-calendar": { repo: "henrygoldsmith07-wq/solstice-calendar", url: "https://github.com/henrygoldsmith07-wq/solstice-calendar", stars: 0, pushedAt: "2026-11-16T17:47:23Z", openIssues: 0, archived: false },
  },
};

const CASES = [
  { name: "desktop-light", viewport: { width: 1280, height: 800 }, colorScheme: "light" },
  { name: "desktop-dark", viewport: { width: 1280, height: 800 }, colorScheme: "dark" },
  { name: "mobile-light", viewport: { width: 390, height: 844 }, colorScheme: "light" },
];

test.describe("visual regression", () => {
  for (const c of CASES) {
    test(`page renders consistently (${c.name})`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: c.viewport,
        colorScheme: c.colorScheme,
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      await page.clock.setFixedTime(FIXED_TIME);
      await page.route("**/data/products.json", (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(PRODUCTS) })
      );
      await page.goto("/");
      await page.waitForLoadState("networkidle");
      // Full-page screenshots do not trigger loading="lazy" images. Scroll
      // through the document first so the app screenshots are actually part
      // of what the baseline verifies, then return to the top.
      await page.evaluate(async () => {
        const step = window.innerHeight;
        for (let y = 0; y < document.documentElement.scrollHeight; y += step) {
          window.scrollTo(0, y);
          await new Promise((r) => setTimeout(r, 80));
        }
        window.scrollTo(0, 0);
      });
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(500); // let live-status fetch settle
      await expect(page).toHaveScreenshot(`${c.name}.png`, { fullPage: true });
      await context.close();
    });
  }
});
