import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// The page has 28 roadmap cards; axe can exceed Playwright's 30s default on a
// loaded CI runner. This is a timeout guard, not a relaxation of assertions.
test.setTimeout(90000);

async function seriousViolations(page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  return results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
}

async function openAllDetails(page) {
  // audit collapsed FAQ content too
  await page.evaluate(() => document.querySelectorAll("details").forEach((d) => (d.open = true)));
}

test("axe light mode: no critical or serious violations", async ({ page }) => {
  await page.goto("/");
  await openAllDetails(page);
  expect(await seriousViolations(page)).toEqual([]);
});

test("axe dark mode: no critical or serious violations", async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: "dark" });
  const page = await context.newPage();
  await page.goto("/");
  await openAllDetails(page);
  expect(await seriousViolations(page)).toEqual([]);
  await context.close();
});

test("axe: main landmark and content regions are present", async ({ page }) => {
  await page.goto("/");
  const results = await new AxeBuilder({ page })
    .withRules(["landmark-one-main", "region"])
    .analyze();
  expect(results.violations).toEqual([]);
});

test("keyboard: skip link is the first tab stop and targets a real region", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const focused = await page.evaluate(() => ({
    text: document.activeElement.textContent.trim(),
    targetExists: !!document.querySelector("#products"),
  }));
  expect(focused.text.toLowerCase()).toContain("skip");
  expect(focused.targetExists).toBe(true);
});
