import { test, expect } from "@playwright/test";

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
