import { test, expect } from "@playwright/test";

// The page is static HTML; these guard the two progressive-enhancement
// behaviours in assets/app.js and the external links that carry the journeys.

test("live product status renders from products.json", async ({ page }) => {
  await page.goto("/");
  const nodes = page.locator("[data-live-repo]");
  expect(await nodes.count()).toBeGreaterThanOrEqual(5);
  // Every wired card gets a status line made from real fetched data.
  for (let i = 0; i < (await nodes.count()); i++) {
    await expect(nodes.nth(i)).not.toBeEmpty();
    await expect(nodes.nth(i)).toContainText(/updated|archived/);
  }
  await expect(
    page.locator('[data-live-repo="henrygoldsmith07-wq/french-practice"]').first()
  ).toContainText(/updated|archived/);
});

test("a failed data fetch degrades silently", async ({ page }) => {
  await page.route("**/data/products.json", (route) =>
    route.fulfill({ status: 500, contentType: "text/plain", body: "nope" })
  );
  await page.goto("/");
  const nodes = page.locator("[data-live-repo]");
  for (let i = 0; i < (await nodes.count()); i++) await expect(nodes.nth(i)).toBeEmpty();
});

test("analytics stays off by default", async ({ page }) => {
  const analyticsRequests = [];
  page.on("request", (r) => {
    if (r.url().includes("plausible.io")) analyticsRequests.push(r.url());
  });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(analyticsRequests).toEqual([]);
  expect(await page.evaluate(() => typeof window.plausible)).toBe("undefined");
});

const RETIRED_HOSTS = [
  "claude-code-alpha-nine.vercel.app",
  "claude-code-5crn.vercel.app",
  "revise-site-henrygoldsmith07-9188s-projects.vercel.app",
  "forq-site-henrygoldsmith07-9188s-projects.vercel.app",
  "daily-debate-site-henrygoldsmith07-9188s-projects.vercel.app",
  "reflect-site-henrygoldsmith07-9188s-projects.vercel.app",
];

test("CTAs use https and never point at retired hosts", async ({ page }) => {
  await page.goto("/");
  const hrefs = await page.locator("[data-cta]").evaluateAll((els) =>
    els.map((el) => el.getAttribute("href"))
  );
  expect(hrefs.length).toBeGreaterThanOrEqual(10);
  for (const href of hrefs) {
    expect(href).toBeTruthy();
    if (/^https?:/i.test(href)) expect(href).toMatch(/^https:/i);
    for (const host of RETIRED_HOSTS) expect(href).not.toContain(host);
  }
});
