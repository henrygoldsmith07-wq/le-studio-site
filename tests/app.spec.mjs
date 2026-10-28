import { test, expect } from "@playwright/test";

// Deterministic payload for the live-status progressive enhancement.
const PRODUCTS = {
  generatedAt: "2026-01-01T00:00:00.000Z",
  source: "api.github.com",
  products: {
    "henrygoldsmith07-wq/french-practice": {
      repo: "henrygoldsmith07-wq/french-practice",
      url: "https://github.com/henrygoldsmith07-wq/french-practice",
      homepage: null,
      description: "",
      stars: 1230,
      forks: 4,
      openIssues: 2,
      pushedAt: "2026-10-20T00:00:00Z",
      archived: false,
      license: null,
    },
    "henrygoldsmith07-wq/solstice-calendar": {
      repo: "henrygoldsmith07-wq/solstice-calendar",
      url: "https://github.com/henrygoldsmith07-wq/solstice-calendar",
      homepage: null,
      description: "",
      stars: 0,
      forks: 0,
      openIssues: 0,
      pushedAt: "2026-10-26T00:00:00Z",
      archived: false,
      license: null,
    },
    "henrygoldsmith07-wq/food-shopping-os": {
      repo: "henrygoldsmith07-wq/food-shopping-os",
      url: "https://github.com/henrygoldsmith07-wq/food-shopping-os",
      homepage: null,
      description: "",
      stars: 0,
      forks: 0,
      openIssues: 0,
      pushedAt: "2026-10-26T00:00:00Z",
      archived: true,
      license: null,
    },
  },
};

async function stubJson(page, url, body, status = 200) {
  await page.route(url, (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) })
  );
}

// Keep the suite hermetic: the analytics opt-in injects a script from
// plausible.io; abort it instead of letting it hit the network.
async function blockExternal(page) {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
}

test.describe("live product status", () => {
  test("renders stars, recency and open issues from products.json", async ({ page }) => {
    await stubJson(page, "**/data/products.json", PRODUCTS);
    await stubJson(page, "**/data/analytics.json", { $comment: "absent" }, 404);
    await page.goto("/");

    const french = page.locator('[data-live-repo="henrygoldsmith07-wq/french-practice"]');
    await expect(french).toHaveText(/★ 1\.2k · updated \d+[dw] ago · 2 open issues/);

    const chrono = page.locator('[data-live-repo="henrygoldsmith07-wq/solstice-calendar"]');
    await expect(chrono).toHaveText(/updated \d+d ago/);

    const forq = page.locator('[data-live-repo="henrygoldsmith07-wq/food-shopping-os"]');
    await expect(forq).toHaveCount(2); // wired in both the products and family grids
    await expect(forq.first()).toHaveText("archived");
  });

  test("leaves the page unchanged when products.json is unavailable", async ({ page }) => {
    await stubJson(page, "**/data/products.json", { message: "not found" }, 404);
    await stubJson(page, "**/data/analytics.json", { $comment: "absent" }, 404);
    await page.goto("/");

    for (const el of await page.locator(".live[data-live-repo]").all()) {
      await expect(el).toHaveText("");
    }
  });

  test("leaves the page unchanged on malformed products.json", async ({ page }) => {
    await page.route("**/data/products.json", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: "{not json" })
    );
    await stubJson(page, "**/data/analytics.json", { $comment: "absent" }, 404);
    await page.goto("/");

    await expect(page.locator(".live[data-live-repo]").first()).toHaveText("");
  });
});

test.describe("CTA tracking", () => {
  test("forwards data-cta ids to the analytics sink when it exists", async ({ page }) => {
    await stubJson(page, "**/data/products.json", PRODUCTS);
    await stubJson(page, "**/data/analytics.json", { $comment: "absent" }, 404);
    await blockExternal(page);
    await page.addInitScript(() => {
      window.__ctaCalls = [];
      window.plausible = (...args) => window.__ctaCalls.push(args);
    });
    await page.goto("/");

    // In-page anchor click: exercises the handler without leaving the page.
    await page.click('[data-cta="hero-explore"]');
    const calls = await page.evaluate(() => window.__ctaCalls);
    expect(calls).toEqual([["CTA", { props: { cta: "hero-explore" } }]]);
  });
});

test.describe("analytics opt-in", () => {
  test("stays fully off without data/analytics.json", async ({ page }) => {
    await stubJson(page, "**/data/products.json", PRODUCTS);
    await stubJson(page, "**/data/analytics.json", { $comment: "absent" }, 404);
    await blockExternal(page);
    await page.goto("/");

    expect(await page.evaluate(() => typeof window.plausible)).toBe("undefined");
    expect(await page.locator('script[src*="plausible.io"]').count()).toBe(0);
  });

  test("injects cookieless Plausible only for an explicit opt-in config", async ({ page }) => {
    await stubJson(page, "**/data/products.json", PRODUCTS);
    await stubJson(page, "**/data/analytics.json", {
      provider: "plausible",
      domain: "le-studio.example",
      cookieless: true,
    });
    await blockExternal(page);
    await page.goto("/");

    const script = page.locator('script[src="https://plausible.io/js/script.manual.js"]');
    await expect(script).toHaveCount(1);
    await expect(script).toHaveAttribute("data-domain", "le-studio.example");
    await expect(script).toHaveAttribute("data-api", "https://plausible.io/api/event");

    // The queue stub must exist before the vendor script loads.
    expect(await page.evaluate(() => typeof window.plausible)).toBe("function");
  });

  test("ignores an opt-in file that is not strictly cookieless", async ({ page }) => {
    await stubJson(page, "**/data/products.json", PRODUCTS);
    await stubJson(page, "**/data/analytics.json", {
      provider: "plausible",
      domain: "le-studio.example",
      cookieless: "yes",
    });
    await blockExternal(page);
    await page.goto("/");

    expect(await page.locator('script[src*="plausible.io"]').count()).toBe(0);
    expect(await page.evaluate(() => typeof window.plausible)).toBe("undefined");
  });
});
